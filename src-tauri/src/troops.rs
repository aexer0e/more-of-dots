//! Troop lines for replay cards: each side's troops over the whole match,
//! simulated once per replay and kept in one append-only file, which the
//! library reads whole at startup.

use crate::player::{engine_name, hidden, resource};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::ffi::OsStr;
use std::fs::{self, OpenOptions};
use replay_sim::replay::{gzip_time, read_json_file, CELL_GROUPS_SINCE};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use tauri::AppHandle;

const CACHE: &str = "replay-troops";
const STORE: &str = "lines.jsonl";
/// Written once the store has dropped the lines an earlier engine made for
/// replays written since War of Dots 1.5.1.2, which finds supply groups
/// differently: those replays are simulated again, and every other line is kept.
const CELL_GROUPS_DONE: &str = "cell-groups.done";
/// Written once the store has dropped the empty lines an earlier engine made for
/// replays of War of Dots 1.5.3, whose commands and end it could not read.
const MATCH_EVENTS_DONE: &str = "match-events.done";
/// Written once the store has dropped the lines made for replays written since
/// War of Dots 1.5.1 before the engine matched its rule for mountain contacts that
/// cancel out.
const BALANCED_MOUNTAINS_DONE: &str = "balanced-mountains.done";
/// When 1.5.1 was released (2026-12-12 17:08:43 UTC).
const BALANCED_MOUNTAINS_SINCE: u64 = 1_797_095_323;
/// Written once the store has dropped the lines made for King of the Mountain games
/// before the engine knew that mode.
const HILL_DONE: &str = "king-of-the-mountain.done";
/// The day before 1.5.4 added King of the Mountain (2026-12-31 00:00 UTC).
const HILL_SINCE: u64 = 1_798_675_200;
/// Points kept per side, enough for a smooth line across a card.
const POINTS: usize = 30;
/// Replays simulated at once, so the library stays responsive.
const WORKERS: usize = 2;
const BATCH: usize = 8;

static STORE_WRITE: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayTroopLines {
    file_path: String,
    /// Each side's troops in hundreds, evenly spaced over the match. Empty
    /// when the replay could not be simulated.
    sides: Vec<Vec<u32>>,
}

#[derive(Deserialize)]
struct EngineTroops {
    strength: Vec<Vec<i64>>,
}

/// Averages `values` into at most `POINTS` evenly spaced buckets.
fn downsample(values: &[i64]) -> Vec<u32> {
    let count = POINTS.min(values.len());
    (0..count)
        .map(|i| {
            let start = i * values.len() / count;
            let end = ((i + 1) * values.len() / count).max(start + 1);
            let bucket = &values[start..end];
            (bucket.iter().sum::<i64>() / bucket.len() as i64).max(0) as u32
        })
        .collect()
}

fn simulate(app: &AppHandle, replay: &Path) -> Result<Vec<Vec<u32>>, String> {
    let executable = resource(app, &engine_name())?;
    let game_dirs = crate::installed_game_dirs();
    let replay_dirs = crate::layout_replay_dirs(app);
    let mut command = Command::new(&executable);
    command
        .arg(replay)
        .args(["--format", "troops", "-o", "-"])
        .args(game_dirs.iter().flat_map(|root| [OsStr::new("--game-dir"), root.as_os_str()]))
        .args(replay_dirs.iter().flat_map(|dir| [OsStr::new("--replay-dir"), dir.as_os_str()]))
        .current_dir(executable.parent().unwrap())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hidden(&mut command);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No console window, and below normal priority: this is background work.
        command.creation_flags(0x0800_0000 | 0x0000_4000);
    }
    let output = command.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let troops: EngineTroops = serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())?;
    Ok(troops.strength.iter().map(|side| downsample(side)).collect())
}

/// Adds one replay's line in a single write, so a crash can only damage the last line.
fn append_to_store(store: &Path, hash: &str, sides: &[Vec<u32>]) -> Result<(), String> {
    let mut line = serde_json::json!({ "h": hash, "s": sides }).to_string();
    line.push('\n');
    let _guard = STORE_WRITE.lock().map_err(|error| error.to_string())?;
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(store)
        .and_then(|mut file| file.write_all(line.as_bytes()))
        .map_err(|error| error.to_string())
}

fn troop_lines(app: &AppHandle, store: &Path, replay: &Path) -> Result<Vec<Vec<u32>>, String> {
    if !replay.is_file() || !crate::is_replay_file(replay) {
        return Err(format!("Replay file is not readable: {}", replay.display()));
    }
    let bytes = fs::read(replay).map_err(|error| error.to_string())?;
    let sides = simulate(app, replay)?;
    append_to_store(store, &format!("{:x}", Sha256::digest(&bytes)), &sides)?;
    Ok(sides)
}

/// Whether the replay was written since then, from its gzip header. One without a
/// header time was not.
fn written_since(since: u64, path: &Path) -> bool {
    let mut header = [0u8; 10];
    let read = fs::File::open(path).and_then(|mut file| file.read_exact(&mut header));
    read.is_ok() && gzip_time(&header).is_some_and(|time| u64::from(time) >= since)
}

/// Whether the replay is a King of the Mountain game.
fn hill_game(path: &Path) -> bool {
    written_since(HILL_SINCE, path) && read_json_file(path).is_ok_and(|replay| replay["mode"] == "king_of_the_mountain")
}

/// Drops, once, the stored lines of the replays `outdated` picks, finding each replay
/// by its hash among the backups. Lines of replays without a backup are kept.
fn drop_lines_of(folder: &Path, backup_dir: &Path, done: &str, outdated: impl Fn(&Path) -> bool) -> Result<(), String> {
    if folder.join(done).exists() {
        return Ok(());
    }
    let backups: HashMap<String, PathBuf> = if folder.join(STORE).exists() {
        fs::read_dir(backup_dir)
            .map_err(|error| error.to_string())?
            .flatten()
            .map(|entry| entry.path())
            .filter_map(|path| Some((path.file_stem()?.to_str()?.to_ascii_lowercase(), path)))
            .collect()
    } else {
        HashMap::new()
    };
    drop_lines(folder, done, |line| line["h"].as_str().and_then(|hash| backups.get(&hash.to_ascii_lowercase())).is_some_and(|path| outdated(path)))
}

/// Drops, once, the stored lines without a single point (see `MATCH_EVENTS_DONE`).
fn drop_empty_lines(folder: &Path) -> Result<(), String> {
    drop_lines(folder, MATCH_EVENTS_DONE, |line| {
        line["s"].as_array().is_some_and(|sides| sides.iter().all(|side| side.as_array().is_some_and(Vec::is_empty)))
    })
}

/// Removes the stored lines `outdated` picks, unless the marker file `done` says it was done before.
fn drop_lines(folder: &Path, done: &str, outdated: impl Fn(&serde_json::Value) -> bool) -> Result<(), String> {
    let done = folder.join(done);
    if done.exists() {
        return Ok(());
    }
    let store = folder.join(STORE);
    let _guard = STORE_WRITE.lock().map_err(|error| error.to_string())?;
    if let Ok(text) = fs::read_to_string(&store) {
        let mut kept = String::with_capacity(text.len());
        let mut dropped = 0;
        for line in text.lines() {
            if serde_json::from_str(line).is_ok_and(|value| outdated(&value)) {
                dropped += 1;
                continue;
            }
            kept.push_str(line);
            kept.push('\n');
        }
        if dropped > 0 {
            let temporary = folder.join(format!("{STORE}.tmp"));
            fs::write(&temporary, kept).map_err(|error| error.to_string())?;
            fs::rename(&temporary, &store).map_err(|error| error.to_string())?;
        }
    }
    fs::write(done, "").map_err(|error| error.to_string())
}

/// Every stored line, as the file's own text for the library to parse.
#[tauri::command]
pub async fn replay_troop_store(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = crate::media_cache_dir(&app, CACHE)?;
        let outdated: [(&str, fn(&Path) -> bool); 3] = [
            (CELL_GROUPS_DONE, |path| written_since(CELL_GROUPS_SINCE, path)),
            (BALANCED_MOUNTAINS_DONE, |path| written_since(BALANCED_MOUNTAINS_SINCE, path)),
            (HILL_DONE, hill_game),
        ];
        for (done, outdated) in outdated {
            if let Err(error) = crate::replay_backup_dir(&app).and_then(|backups| drop_lines_of(&folder, &backups, done, outdated)) {
                eprintln!("Could not drop outdated troop lines ({done}): {error}");
            }
        }
        if let Err(error) = drop_empty_lines(&folder) {
            eprintln!("Could not drop empty troop lines: {error}");
        }
        let store = folder.join(STORE);
        match fs::read_to_string(store) {
            Ok(text) => Ok(text),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
            Err(error) => Err(error.to_string()),
        }
    })
    .await
    .map_err(|error| format!("Troop lines task failed: {error}"))?
}

#[tauri::command]
pub async fn replay_troop_lines(app: AppHandle, file_paths: Vec<String>) -> Result<Vec<ReplayTroopLines>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = crate::media_cache_dir(&app, CACHE)?.join(STORE);
        let paths = file_paths.into_iter().take(BATCH).collect::<Vec<_>>();
        let next = AtomicUsize::new(0);
        let results = Mutex::new(Vec::with_capacity(paths.len()));
        std::thread::scope(|scope| {
            for _ in 0..WORKERS.min(paths.len()) {
                scope.spawn(|| loop {
                    let Some(file_path) = paths.get(next.fetch_add(1, Ordering::Relaxed)) else { break };
                    // A replay that cannot be simulated gets no lines; its card still shows.
                    let sides = troop_lines(&app, &store, &PathBuf::from(file_path)).unwrap_or_else(|error| {
                        eprintln!("{error}");
                        Vec::new()
                    });
                    if let Ok(mut results) = results.lock() {
                        results.push(ReplayTroopLines { file_path: file_path.clone(), sides });
                    }
                });
            }
        });
        results.into_inner().map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("Troop lines task failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downsample_averages_into_even_buckets() {
        let values = (0..60).collect::<Vec<i64>>();
        let points = downsample(&values);
        assert_eq!(points.len(), POINTS);
        assert_eq!(points[0], 0);
        assert_eq!(points[POINTS - 1], 58);
        assert_eq!(downsample(&[5, 7]), vec![5, 7]);
        assert!(downsample(&[]).is_empty());
    }

    #[test]
    fn the_store_gains_one_line_per_replay() {
        let folder = tempfile::tempdir().unwrap();
        let store = folder.path().join(STORE);
        append_to_store(&store, "a", &[vec![1, 2], vec![3, 4]]).unwrap();
        append_to_store(&store, "b", &[]).unwrap();
        assert_eq!(fs::read_to_string(&store).unwrap(), "{\"h\":\"a\",\"s\":[[1,2],[3,4]]}\n{\"h\":\"b\",\"s\":[]}\n");
    }

    #[test]
    fn empty_lines_are_dropped_once() {
        let folder = tempfile::tempdir().unwrap();
        let store = folder.path().join(STORE);
        append_to_store(&store, "kept", &[vec![4, 3], vec![]]).unwrap();
        append_to_store(&store, "empty", &[vec![], vec![]]).unwrap();
        drop_empty_lines(folder.path()).unwrap();
        let kept = "{\"h\":\"kept\",\"s\":[[4,3],[]]}\n";
        assert_eq!(fs::read_to_string(&store).unwrap(), kept);
        append_to_store(&store, "empty", &[vec![], vec![]]).unwrap();
        drop_empty_lines(folder.path()).unwrap();
        assert_eq!(fs::read_to_string(&store).unwrap(), format!("{kept}{{\"h\":\"empty\",\"s\":[[],[]]}}\n"));
    }

    #[test]
    fn only_lines_of_replays_written_since_1_5_1_2_are_dropped_once() {
        let folder = tempfile::tempdir().unwrap();
        let backups = tempfile::tempdir().unwrap();
        let gzip_at = |time: u32| {
            let mut bytes = vec![0x1f, 0x8b, 8, 0];
            bytes.extend_from_slice(&time.to_le_bytes());
            bytes.extend_from_slice(&[0, 255]);
            bytes
        };
        fs::write(backups.path().join("OLD.rep"), gzip_at(CELL_GROUPS_SINCE as u32 - 1)).unwrap();
        fs::write(backups.path().join("new.rep"), gzip_at(CELL_GROUPS_SINCE as u32)).unwrap();
        let store = folder.path().join(STORE);
        for hash in ["old", "new", "missing"] {
            append_to_store(&store, hash, &[vec![1]]).unwrap();
        }
        drop_lines_of(folder.path(), backups.path(), CELL_GROUPS_DONE, |path| written_since(CELL_GROUPS_SINCE, path)).unwrap();
        let kept = "{\"h\":\"old\",\"s\":[[1]]}\n{\"h\":\"missing\",\"s\":[[1]]}\n";
        assert_eq!(fs::read_to_string(&store).unwrap(), kept);
        // Lines made again afterwards stay.
        append_to_store(&store, "new", &[vec![2]]).unwrap();
        drop_lines_of(folder.path(), backups.path(), CELL_GROUPS_DONE, |path| written_since(CELL_GROUPS_SINCE, path)).unwrap();
        assert!(fs::read_to_string(&store).unwrap().ends_with("{\"h\":\"new\",\"s\":[[2]]}\n"));
    }

    #[test]
    fn only_lines_of_king_of_the_mountain_games_are_dropped() {
        let folder = tempfile::tempdir().unwrap();
        let backups = tempfile::tempdir().unwrap();
        let store = folder.path().join(STORE);
        for mode in ["classic", "king_of_the_mountain"] {
            let mut file = flate2::GzBuilder::new().mtime(HILL_SINCE as u32 + 1).write(Vec::new(), flate2::Compression::fast());
            file.write_all(format!("{{\"version\":\"1.5.4\",\"mode\":\"{mode}\"}}").as_bytes()).unwrap();
            fs::write(backups.path().join(format!("{mode}.rep")), file.finish().unwrap()).unwrap();
            append_to_store(&store, mode, &[vec![1]]).unwrap();
        }
        drop_lines_of(folder.path(), backups.path(), HILL_DONE, hill_game).unwrap();
        assert_eq!(fs::read_to_string(&store).unwrap(), "{\"h\":\"classic\",\"s\":[[1]]}\n");
    }
}
