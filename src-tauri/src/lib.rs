use std::collections::{BTreeMap, HashMap, HashSet};
use std::env;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use serde::de::{IgnoredAny, MapAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};

mod audio;
mod game;
mod installed_maps;
mod maps;
mod nations;
mod export;
mod player;
mod replay_map;
mod video;
mod storage;
mod thumbnails;
mod troops;

use installed_maps::{InstalledMaps, SurfaceDigest};

const FPS: f64 = 30.0;
/// Free-for-alls have up to ten sides.
pub(crate) const MAX_TEAMS: usize = 10;
const DEFAULT_REPLAY_PAGE_SIZE: usize = 100;
const MAX_REPLAY_PAGE_SIZE: usize = 100;
const REPLAY_PLAYER_LABEL: &str = "replayPlayer";
const REPLAY_PLAYER_WIDTH: f64 = 960.0;
const REPLAY_PLAYER_HEIGHT: f64 = 540.0;
const REPLAY_BACKUP_DIR_NAME: &str = "replay-backups";
const REPLAY_INDEX_FILE_NAME: &str = "replay-index.json";
// Version 6 stores a digest of each embedded map instead of the image itself;
// version 7 records whether the replay carries the map deployment it needs;
// version 8 keeps every player of free-for-alls with up to ten sides.
const REPLAY_INDEX_VERSION: u32 = 12;
const REPLAY_THUMBNAIL_CACHE: &str = "replay-thumbnails";
// A listing prepared at startup is served to the window's first request.
const WARM_LISTING_LIFETIME: Duration = Duration::from_secs(20);



#[derive(Default)]
struct ReplayMediaCatalog {
    thumbnails: Mutex<HashMap<String, ReplayThumbnailSource>>,
}

#[derive(Clone, Debug)]
enum ReplayThumbnailSource {
    // An embedded map, cached as `<key>.png` when the replay is indexed and
    // re-extracted from the replay if that file is gone.
    Embedded(PathBuf),
    File(PathBuf),
}

/// The replay index, kept in memory after the first listing so refreshes only
/// look at file metadata instead of re-reading the whole index file.
#[derive(Default)]
struct ReplayLibrary {
    index: Mutex<Option<ReplayIndexStore>>,
    warm: Mutex<Option<(Instant, ReplayListPayload)>>,
    // The latest indexing progress, for a window that starts listening late.
    progress: Mutex<Option<Value>>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct CustomMapDigest {
    hash: String,
    #[serde(default)]
    decoded: bool,
    // Whether the replay is a Nations game (see nations_game), and its map's cell on
    // the world map ("F15"), when it could be placed.
    #[serde(default)]
    nations: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    nation_cell: Option<String>,
}

impl CustomMapDigest {
    fn surface(&self) -> SurfaceDigest {
        SurfaceDigest { hash: self.hash.clone(), decoded: self.decoded }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlayerSummary {
    name: String,
    team_index: usize,
    winner: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReplaySummary {
    file_name: String,
    file_path: String,
    #[serde(default)]
    version: Option<String>,
    // The game's match format ("1v1", "2v2", "v3", "v4", "ffa", "blitz", "experiment", "avalanche").
    #[serde(default)]
    mode: Option<String>,
    // Players per side; 2v2 replays list two usernames for each color.
    #[serde(default)]
    team_size: usize,
    players: Vec<PlayerSummary>,
    #[serde(default)]
    draw: bool,
    length: String,
    duration_seconds: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thumbnail_data_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thumbnail_key: Option<String>,
    modified: u64,
    score_delta: Option<i64>,
    #[serde(default)]
    event_label: Option<String>,
    #[serde(default)]
    map_key: Option<String>,
    #[serde(default)]
    map_label: Option<String>,
    // The SHA-256 of the file, set when listing. Its first 16 characters are the
    // replay's id on the share service.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hash: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct ParsedReplay {
    summary: ReplaySummary,
    result: Option<Value>,
    map_id: Option<String>,
    // The embedded image is only held between parsing and indexing.
    #[serde(skip)]
    custom_map_surface: Option<String>,
    #[serde(default)]
    custom_map: Option<CustomMapDigest>,
    #[serde(default)]
    has_map: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GameMapRecord {
    id: String,
    file_name: String,
    file_path: String,
    name: String,
    data: Value,
    created_at: u64,
    updated_at: u64,
    width: u32,
    height: u32,
    team_count: usize,
    status: String,
    issue: Option<String>,
    game_file_path: Option<String>,
}

#[derive(Clone)]
struct ReplayCandidate {
    path: PathBuf,
    original_path: PathBuf,
    file_name: String,
    modified: u64,
    size: u64,
    known_hash: Option<String>,
    is_backup: bool,
    thumbnail_replay_dir: Option<PathBuf>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct ReplayIndexEntry {
    path_key: String,
    original_path: String,
    backup_path: String,
    file_name: String,
    modified: u64,
    size: u64,
    hash: String,
    parsed: Option<ParsedReplay>,
    /// Whether `parsed` was read by a version that knows the match_over event
    /// replays end with since 1.5.3. Entries without a result are read again once.
    reads_match_over: bool,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct ReplayIndexStore {
    version: u32,
    entries: BTreeMap<String, ReplayIndexEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReplayListPayload {
    replays: Vec<ReplaySummary>,
    total_candidates: usize,
    has_more: bool,
    next_offset: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReplayThumbnailPath {
    thumbnail_key: String,
    file_path: String,
    data_url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReplayUploadResult {
    file_name: String,
    replay_path: String,
    backup_path: String,
    // The game's replay folder already held this replay.
    already_added: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReplayLaunchRequest {
    file_name: String,
    file_path: String,
}

fn app_runtime_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

fn system_time_millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis().min(u128::from(u64::MAX)) as u64)
        .unwrap_or(0)
}

fn replay_backup_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let path = app_runtime_dir(app)?.join(REPLAY_BACKUP_DIR_NAME);
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

/// The player's replay folders and backups. The engine looks in them for the
/// starting layout of a numbered map its own catalog lacks.
pub(crate) fn layout_replay_dirs(app: &AppHandle) -> Vec<PathBuf> {
    let mut dirs = discover_replay_dirs();
    if let Ok(backups) = replay_backup_dir(app) {
        push_unique_path(&mut dirs, backups);
    }
    dirs
}

fn replay_index_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_runtime_dir(app)?.join(REPLAY_INDEX_FILE_NAME))
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file =
        File::open(path).map_err(|error| format!("Could not open {}: {error}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];

    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }

    Ok(format!("{:x}", hasher.finalize()))
}

fn replay_backup_extension(path: &Path) -> String {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .filter(|extension| matches!(extension.as_str(), "rep" | "json"))
        .unwrap_or_else(|| "rep".to_string())
}

fn backup_path_for_hash(backup_dir: &Path, hash: &str, source_path: &Path) -> PathBuf {
    backup_dir.join(format!("{hash}.{}", replay_backup_extension(source_path)))
}

fn existing_backup_path(backup_dir: &Path, hash: &str) -> Option<PathBuf> {
    fs::read_dir(backup_dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .find(|path| {
            path.file_stem()
                .and_then(|stem| stem.to_str())
                .is_some_and(|stem| stem.eq_ignore_ascii_case(hash))
                && is_replay_file(path)
        })
}

/// Backup files by their lowercase hash, from one listing of the backup folder.
type BackupFiles = HashMap<String, PathBuf>;

fn backup_replay_file(
    source_path: &Path,
    hash: &str,
    backup_dir: &Path,
    known_backups: Option<&BackupFiles>,
) -> Result<PathBuf, String> {
    if source_path
        .parent()
        .is_some_and(|parent| path_key(parent) == path_key(backup_dir))
    {
        return Ok(source_path.to_path_buf());
    }

    let existing = match known_backups {
        Some(backups) => backups.get(&hash.to_ascii_lowercase()).cloned(),
        None => existing_backup_path(backup_dir, hash),
    };
    let target = existing.unwrap_or_else(|| backup_path_for_hash(backup_dir, hash, source_path));
    if !target.exists() {
        fs::copy(source_path, &target).map_err(|error| {
            format!(
                "Could not back up replay {} to {}: {error}",
                source_path.display(),
                target.display()
            )
        })?;
    }
    Ok(target)
}

fn candidate_file_name(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("replay.rep")
        .to_string()
}

// Directory listings already carry size and times on Windows, so candidates are
// built from them instead of opening every replay.
fn replay_candidate_from_entry(
    entry: &fs::DirEntry,
    thumbnail_replay_dir: Option<PathBuf>,
    known_hash: Option<String>,
    is_backup: bool,
) -> Option<ReplayCandidate> {
    let path = entry.path();
    if !is_replay_file(&path) {
        return None;
    }
    let metadata = entry.metadata().ok()?;
    if !metadata.is_file() {
        return None;
    }
    Some(ReplayCandidate {
        path: path.clone(),
        original_path: path.clone(),
        file_name: candidate_file_name(&path),
        modified: metadata
            .modified()
            .ok()
            .and_then(system_time_to_secs)
            .unwrap_or(0),
        size: metadata.len(),
        known_hash,
        is_backup,
        thumbnail_replay_dir,
    })
}

fn replay_candidate_key(candidate: &ReplayCandidate) -> String {
    candidate
        .known_hash
        .as_deref()
        .map(|hash| format!("hash:{}", hash.to_ascii_lowercase()))
        .unwrap_or_else(|| format!("path:{}", path_key(&candidate.original_path)))
}

fn insert_candidate(
    candidates: &mut BTreeMap<String, ReplayCandidate>,
    candidate: ReplayCandidate,
) {
    let key = replay_candidate_key(&candidate);
    candidates
        .entry(key)
        .and_modify(|existing| {
            if existing.thumbnail_replay_dir.is_none() && candidate.thumbnail_replay_dir.is_some() {
                existing.thumbnail_replay_dir = candidate.thumbnail_replay_dir.clone();
            }
            if existing.is_backup && !candidate.is_backup {
                *existing = candidate.clone();
            } else if existing.is_backup == candidate.is_backup
                && candidate.modified > existing.modified
            {
                *existing = candidate.clone();
            }
        })
        .or_insert(candidate);
}

fn dedupe_replay_candidates_by_hash(
    candidates: Vec<ReplayCandidate>,
) -> (Vec<ReplayCandidate>, Vec<String>) {
    let mut deduped: BTreeMap<String, ReplayCandidate> = BTreeMap::new();
    let mut errors = Vec::new();

    for mut candidate in candidates {
        if candidate.known_hash.is_none() {
            match sha256_file(&candidate.path) {
                Ok(hash) => candidate.known_hash = Some(hash),
                Err(error) => {
                    errors.push(format!("Skipping {}: {error}", candidate.path.display()));
                    continue;
                }
            }
        }
        insert_candidate(&mut deduped, candidate);
    }

    let mut candidates = deduped.into_values().collect::<Vec<_>>();
    candidates.sort_by(|left, right| {
        right
            .modified
            .cmp(&left.modified)
            .then_with(|| left.file_name.cmp(&right.file_name))
    });
    (candidates, errors)
}

fn collect_replay_candidates(
    app: &AppHandle,
    replay_index: &ReplayIndexStore,
) -> Result<(Vec<ReplayCandidate>, BackupFiles), String> {
    let replay_dirs = discover_replay_dirs();
    let fallback_thumbnail_dir = replay_dirs.first().cloned();
    let mut candidates: BTreeMap<String, ReplayCandidate> = BTreeMap::new();

    for replay_dir in &replay_dirs {
        let entries = fs::read_dir(replay_dir).map_err(|error| {
            format!(
                "Could not read replay folder {}: {error}",
                replay_dir.display()
            )
        })?;

        for entry in entries.flatten() {
            if let Some(mut candidate) =
                replay_candidate_from_entry(&entry, Some(replay_dir.clone()), None, false)
            {
                if let Some(entry) = replay_index
                    .entries
                    .get(&path_key(&candidate.original_path))
                {
                    if replay_index_entry_matches_metadata(entry, &candidate) {
                        candidate.known_hash = Some(entry.hash.clone());
                    }
                }
                insert_candidate(&mut candidates, candidate);
            }
        }
    }

    let backup_dir = replay_backup_dir(app)?;
    let backup_entries = fs::read_dir(&backup_dir).map_err(|error| {
        format!(
            "Could not read replay backup folder {}: {error}",
            backup_dir.display()
        )
    })?;
    let mut backups = BackupFiles::new();
    for entry in backup_entries.flatten() {
        let backup_path = entry.path();
        let hash = backup_path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .filter(|stem| {
                stem.len() == 64 && stem.chars().all(|character| character.is_ascii_hexdigit())
            })
            .map(ToOwned::to_owned);
        if let Some(candidate) =
            replay_candidate_from_entry(&entry, fallback_thumbnail_dir.clone(), hash.clone(), true)
        {
            if let Some(hash) = hash {
                backups.entry(hash.to_ascii_lowercase()).or_insert(backup_path);
            }
            insert_candidate(&mut candidates, candidate);
        }
    }

    let mut candidates = candidates.into_values().collect::<Vec<_>>();
    candidates.sort_by(|left, right| {
        right
            .modified
            .cmp(&left.modified)
            .then_with(|| left.file_name.cmp(&right.file_name))
    });
    Ok((candidates, backups))
}

fn load_replay_index(path: &Path) -> ReplayIndexStore {
    let empty = || ReplayIndexStore {
        version: REPLAY_INDEX_VERSION,
        entries: BTreeMap::new(),
    };
    let Ok(bytes) = fs::read(path) else {
        return empty();
    };
    if let Ok(store) = serde_json::from_slice::<ReplayIndexStore>(&bytes) {
        if store.version == REPLAY_INDEX_VERSION {
            return store;
        }
    }
    // Summaries from another schema are rebuilt, but file hashes are still valid
    // and spare hashing every replay again.
    let Ok(mut value) = serde_json::from_slice::<Value>(&bytes) else {
        return empty();
    };
    let Some(entries) = value.get_mut("entries").and_then(Value::as_object_mut) else {
        return empty();
    };
    entries.retain(|_, entry| {
        entry.get("hash").and_then(Value::as_str).is_some_and(|hash| !hash.is_empty())
    });
    for entry in entries.values_mut() {
        if let Some(entry) = entry.as_object_mut() {
            entry.remove("parsed");
        }
    }
    value["version"] = json!(REPLAY_INDEX_VERSION);
    serde_json::from_value::<ReplayIndexStore>(value).unwrap_or_else(|_| empty())
}

fn write_replay_index(path: &Path, store: &ReplayIndexStore) -> Result<(), String> {
    let text = serde_json::to_vec(store).map_err(|error| error.to_string())?;
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, text)
        .map_err(|error| format!("Could not write {}: {error}", temporary.display()))?;
    fs::rename(&temporary, path)
        .map_err(|error| format!("Could not write {}: {error}", path.display()))
}

fn replay_index_entry_matches_metadata(
    entry: &ReplayIndexEntry,
    candidate: &ReplayCandidate,
) -> bool {
    entry.path_key == path_key(&candidate.original_path)
        && path_key_from_str(&entry.original_path) == path_key(&candidate.original_path)
        && entry.modified == candidate.modified
        && entry.size == candidate.size
}

fn replay_index_entry_matches(entry: &ReplayIndexEntry, candidate: &ReplayCandidate) -> bool {
    replay_index_entry_matches_metadata(entry, candidate)
        && entry
            .parsed
            .as_ref()
            .and_then(|parsed| parsed.summary.version.as_deref())
            .is_some_and(|version| !version.trim().is_empty())
}

fn parsed_replay_from_index(
    entry: &ReplayIndexEntry,
    candidate: &ReplayCandidate,
    backups: &BackupFiles,
) -> Option<ParsedReplay> {
    if !replay_index_entry_matches(entry, candidate) {
        return None;
    }

    let mut parsed = entry.parsed.clone()?;
    if !entry.reads_match_over && parsed.result.is_none() && parsed.summary.version.as_deref().is_some_and(replay_sim::replay::records_events) {
        return None;
    }
    parsed.summary.file_name = candidate.file_name.clone();
    parsed.summary.modified = candidate.modified;
    parsed.summary.thumbnail_data_url = None;
    let backed_up = backups
        .get(&entry.hash.to_ascii_lowercase())
        .is_some_and(|path| path_key(path) == path_key_from_str(&entry.backup_path));
    parsed.summary.file_path = if backed_up {
        entry.backup_path.clone()
    } else {
        candidate.original_path.to_string_lossy().to_string()
    };
    Some(parsed)
}

fn parse_replay_candidate(
    candidate: &ReplayCandidate,
    backup_dir: &Path,
    backups: &BackupFiles,
) -> Result<(ParsedReplay, ReplayIndexEntry), String> {
    let hash = match candidate.known_hash.as_deref() {
        Some(hash) => hash.to_string(),
        None => sha256_file(&candidate.path)?,
    };
    let backup_path = backup_replay_file(&candidate.path, &hash, backup_dir, Some(backups))?;
    let mut parsed = parse_replay(&backup_path)?;
    // The index keeps only the embedded map's digest; thumbnails are made
    // from the replay when a card first needs one.
    parsed.custom_map_surface = None;
    parsed.summary.file_name = candidate.file_name.clone();
    parsed.summary.modified = candidate.modified;
    parsed.summary.file_path = backup_path.to_string_lossy().to_string();
    parsed.summary.thumbnail_data_url = None;

    let entry = ReplayIndexEntry {
        path_key: path_key(&candidate.original_path),
        original_path: candidate.original_path.to_string_lossy().to_string(),
        backup_path: backup_path.to_string_lossy().to_string(),
        file_name: candidate.file_name.clone(),
        modified: candidate.modified,
        size: candidate.size,
        hash,
        parsed: Some(parsed.clone()),
        reads_match_over: true,
    };
    Ok((parsed, entry))
}

fn path_key_from_str(value: &str) -> String {
    value.replace('/', r"\").to_ascii_lowercase()
}

#[cfg(test)]
fn png_data_url(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    Some(format!("data:image/png;base64,{}", BASE64.encode(bytes)))
}

fn sha256_text(value: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(value.as_bytes());
    format!("{:x}", hasher.finalize())
}

fn media_cache_dir(app: &AppHandle, category: &str) -> Result<PathBuf, String> {
    let path = app_runtime_dir(app)?.join("media-cache").join(category);
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

fn cache_media_file(app: &AppHandle, category: &str, source: &Path) -> Result<PathBuf, String> {
    let metadata = fs::metadata(source)
        .map_err(|error| format!("Could not inspect {}: {error}", source.display()))?;
    if !metadata.is_file() {
        return Err(format!("Media file does not exist: {}", source.display()));
    }
    let signature = format!(
        "{}|{}|{}",
        path_key(source),
        metadata.len(),
        metadata.modified().map(system_time_millis).unwrap_or(0)
    );
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| {
            value
                .chars()
                .all(|character| character.is_ascii_alphanumeric())
        })
        .unwrap_or("bin");
    let destination =
        media_cache_dir(app, category)?.join(format!("{}.{}", sha256_text(&signature), extension));
    let current_length = fs::metadata(&destination).ok().map(|value| value.len());
    if current_length != Some(metadata.len()) {
        fs::copy(source, &destination).map_err(|error| {
            format!(
                "Could not cache media {} as {}: {error}",
                source.display(),
                destination.display()
            )
        })?;
    }
    Ok(destination)
}

fn discover_replay_dirs() -> Vec<PathBuf> {
    game::content_dirs()
        .into_iter()
        .map(|dir| dir.join("replays"))
        .filter(|path| path.is_dir())
        .collect()
}

fn primary_replay_dir() -> Result<PathBuf, String> {
    if let Some(path) = discover_replay_dirs().into_iter().next() {
        return Ok(path);
    }
    let game_dir = game::content_dirs()
        .into_iter()
        .next()
        .ok_or_else(|| "War of Dots installation folder was not found.".to_string())?;
    let replay_dir = game_dir.join("replays");
    fs::create_dir_all(&replay_dir).map_err(|error| {
        format!(
            "Could not create replay folder {}: {error}",
            replay_dir.display()
        )
    })?;
    Ok(replay_dir)
}

fn discover_map_editor_dirs() -> Vec<PathBuf> {
    game::content_dirs()
        .into_iter()
        .map(|dir| dir.join("map_editor"))
        .filter(|path| path.is_dir())
        .collect()
}

fn safe_map_file_name(file_name: &str) -> Result<String, String> {
    let name = file_name.trim();
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name == "."
        || name == ".."
        || !name.to_ascii_lowercase().ends_with(".txt")
    {
        return Err("Map filename must be a .txt file in War of Dots map_editor.".to_string());
    }
    Ok(name.to_string())
}

fn read_gzip_json_file(path: &Path) -> Result<Value, String> {
    let file =
        File::open(path).map_err(|error| format!("Could not open {}: {error}", path.display()))?;
    let mut decoder = GzDecoder::new(file);
    let mut text = String::new();
    decoder
        .read_to_string(&mut text)
        .map_err(|error| format!("Could not decompress {}: {error}", path.display()))?;
    serde_json::from_str(&text)
        .map_err(|error| format!("Map JSON is invalid in {}: {error}", path.display()))
}

fn write_gzip_json_file(path: &Path, value: &Value) -> Result<(), String> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    let text = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    encoder
        .write_all(&text)
        .map_err(|error| format!("Could not compress map JSON: {error}"))?;
    let bytes = encoder
        .finish()
        .map_err(|error| format!("Could not finish map gzip stream: {error}"))?;
    maps::atomic_write(path, &bytes)
}

fn png_dimensions_from_base64(base64_png: &str) -> Option<(u32, u32)> {
    let bytes = BASE64.decode(base64_png.trim().as_bytes()).ok()?;
    if bytes.len() < 24 || bytes.get(0..8)? != b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    let width = u32::from_be_bytes(bytes.get(16..20)?.try_into().ok()?);
    let height = u32::from_be_bytes(bytes.get(20..24)?.try_into().ok()?);
    (width > 0 && height > 0).then_some((width, height))
}

/// The game has no map mode: a map has as many teams as it has unit lists.
fn map_team_count(data: &Value) -> usize {
    let lists = |key: &str| data.get(key).and_then(Value::as_array).map(Vec::len).unwrap_or(0);
    lists("infantry").max(lists("tanks")).clamp(2, MAX_TEAMS)
}

fn map_dimensions(data: &Value) -> (u32, u32) {
    data.get("map_surface")
        .and_then(Value::as_str)
        .and_then(png_dimensions_from_base64)
        .unwrap_or((960, 540))
}

fn solid_map_surface_base64(width: u32, height: u32) -> Result<String, String> {
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, width, height);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|error| format!("Could not create default map PNG: {error}"))?;
        let mut pixels = vec![0u8; (width as usize) * (height as usize) * 3];
        for chunk in pixels.chunks_exact_mut(3) {
            chunk[0] = 0xA1;
            chunk[1] = 0xC2;
            chunk[2] = 0x46;
        }
        writer
            .write_image_data(&pixels)
            .map_err(|error| format!("Could not write default map PNG: {error}"))?;
    }
    Ok(BASE64.encode(bytes))
}

/// A blank map in the game's format: the six fields the game reads.
fn default_game_map_value(team_count: usize) -> Result<Value, String> {
    blank_game_map_value(team_count, 960, 540)
}

/// An empty map with a plain terrain of the given size. The game plays a 960 x 540
/// terrain on a 1600 x 900 battlefield, a 1920 x 1080 one on 1920 x 1080 and the
/// large free-for-all maps' 3840 x 2160 one on 3840 x 2160.
fn blank_game_map_value(team_count: usize, width: u32, height: u32) -> Result<Value, String> {
    let team_count = team_count.clamp(2, MAX_TEAMS);
    Ok(json!({
        "map_surface": solid_map_surface_base64(width, height)?,
        "infantry": vec![Vec::<Value>::new(); team_count],
        "tanks": vec![Vec::<Value>::new(); team_count],
        "cities": Vec::<Value>::new(),
        "capitals": Vec::<Value>::new(),
        "bridges": Vec::<Value>::new(),
    }))
}

fn display_name_for_map_file(file_name: &str) -> String {
    file_name
        .strip_suffix(".txt")
        .unwrap_or(file_name)
        .replace('_', " ")
}

/// The file name stem for a map name: what a file name may hold on every system,
/// with runs of spaces joined, at most 64 characters. The game and the library
/// show a map by its file name.
fn map_file_stem(name: &str) -> Result<String, String> {
    let kept: String = name
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
        .collect();
    let joined = kept.split_whitespace().collect::<Vec<_>>().join(" ");
    let stem: String = joined.chars().take(64).collect();
    let stem = stem.trim_start_matches('.').trim_end_matches(['.', ' ']).to_string();
    if stem.is_empty() {
        return Err("Enter a map name with letters or numbers.".into());
    }
    let upper = stem.to_ascii_uppercase();
    let base = upper.split('.').next().unwrap_or_default();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&base)
        || ((base.starts_with("COM") || base.starts_with("LPT")) && base.len() == 4 && base.as_bytes()[3].is_ascii_digit());
    if reserved {
        return Err(format!("{stem} cannot be used as a file name. Choose another name."));
    }
    Ok(stem)
}

fn validate_game_map_value(value: &Value) -> Result<(), String> {
    if !value.is_object() {
        return Err("Map data must be a JSON object.".to_string());
    }
    if value.get("map_surface").and_then(Value::as_str).is_none() {
        return Err("Map data is missing string field map_surface.".to_string());
    }
    for key in ["infantry", "tanks", "cities", "capitals", "bridges"] {
        if value.get(key).and_then(Value::as_array).is_none() {
            return Err(format!("Map data is missing array field {key}."));
        }
    }
    if value
        .get("map_surface")
        .and_then(Value::as_str)
        .and_then(png_dimensions_from_base64)
        .is_none()
    {
        return Err("Map surface must be a base64 PNG image.".to_string());
    }
    Ok(())
}

fn push_unique_path(paths: &mut Vec<PathBuf>, path: PathBuf) {
    let key = path_key(&path);
    if paths.iter().any(|existing| path_key(existing) == key) {
        return;
    }

    paths.push(path);
}

fn path_key(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', r"\")
        .to_ascii_lowercase()
}

#[derive(Clone, Debug)]
struct HomePlayerCandidate {
    normalized_name: String,
    replay_count: usize,
    first_seen: usize,
}

fn home_player_candidates(replays: &[ParsedReplay]) -> Vec<HomePlayerCandidate> {
    let mut counts: HashMap<String, HomePlayerCandidate> = HashMap::new();
    let mut next_first_seen = 0;

    for replay in replays {
        let mut seen_in_replay = HashSet::new();
        for player in &replay.summary.players {
            if is_fallback_player_name(&player.name) {
                continue;
            }

            let key = player.name.to_ascii_lowercase();
            if !seen_in_replay.insert(key.clone()) {
                continue;
            }

            let entry = counts.entry(key.clone()).or_insert_with(|| {
                let first_seen = next_first_seen;
                next_first_seen += 1;
                HomePlayerCandidate {
                    normalized_name: key,
                    replay_count: 0,
                    first_seen,
                }
            });
            entry.replay_count += 1;
        }
    }

    let mut candidates = counts.into_values().collect::<Vec<_>>();
    candidates.sort_by(|left, right| {
        right
            .replay_count
            .cmp(&left.replay_count)
            .then_with(|| left.first_seen.cmp(&right.first_seen))
    });
    candidates.truncate(3);
    candidates
}

fn replay_home_player(
    players: &[PlayerSummary],
    candidates: &[HomePlayerCandidate],
) -> Option<String> {
    if team_count(players) != 2 {
        return None;
    }

    let eligible = players
        .iter()
        .filter_map(|player| {
            candidates
                .iter()
                .find(|candidate| candidate.normalized_name.eq_ignore_ascii_case(&player.name))
                .map(|candidate| (player, candidate.replay_count))
        })
        .collect::<Vec<_>>();

    // The player seen in the most replays, when no one else ties.
    let most = eligible.iter().map(|(_, count)| *count).max()?;
    match eligible.iter().filter(|(_, count)| *count == most).collect::<Vec<_>>().as_slice() {
        [(player, _)] => Some(player.name.clone()),
        _ => None,
    }
}

fn team_count(players: &[PlayerSummary]) -> usize {
    players.iter().map(|player| player.team_index).collect::<HashSet<_>>().len()
}

fn is_fallback_player_name(name: &str) -> bool {
    let Some(number) = name.strip_prefix("Player ") else {
        return false;
    };

    number.parse::<usize>().is_ok()
}

/// Lists the home player's team first, with the home player first in it.
fn put_home_player_first(players: &mut [PlayerSummary], home_player: &str) {
    let Some(home_team) = home_team_index(players, Some(home_player)) else {
        return;
    };
    players.sort_by_key(|player| {
        (player.team_index != home_team, !player.name.eq_ignore_ascii_case(home_player))
    });
}

fn is_replay_file(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| matches!(extension.to_ascii_lowercase().as_str(), "rep" | "json"))
        .unwrap_or(false)
}

fn parse_replay(path: &Path) -> Result<ParsedReplay, String> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    let json_bytes = if bytes.starts_with(&[0x1f, 0x8b]) {
        let mut decoder = GzDecoder::new(bytes.as_slice());
        let mut decoded = Vec::new();
        decoder
            .read_to_end(&mut decoded)
            .map_err(|error| error.to_string())?;
        decoded
    } else {
        bytes
    };

    let (raw, end_frame) = match serde_json::from_slice::<ReplayHeader>(&json_bytes) {
        Ok(header) => {
            let raw = Value::Object(header.fields);
            let end_frame = raw.get("end").and_then(Value::as_f64).unwrap_or(header.last_frame);
            (raw, end_frame)
        }
        Err(_) => {
            let raw: Value = serde_json::from_slice(&json_bytes).map_err(|error| error.to_string())?;
            let end_frame = replay_end_frame(&raw);
            (raw, end_frame)
        }
    };
    let (mut end_frame, mut result) = (end_frame, raw.get("result").cloned());
    // Since 1.5.3 the end and result are the match's last event, among the frames skipped above.
    if raw.get("end").is_none() && result.is_none() {
        let full: Value = serde_json::from_slice(&json_bytes).map_err(|error| error.to_string())?;
        if let Some((frame, outcome)) = replay_sim::replay::match_over(&full) {
            end_frame = f64::from(frame);
            result = Some(outcome).filter(|outcome| !outcome.is_null());
        }
    }
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("replay")
        .to_string();
    let modified = path
        .metadata()
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(system_time_to_secs)
        .unwrap_or(0);
    let players: Vec<PlayerSummary> = replay_players(&raw)
        .into_iter()
        .map(|(team_index, name)| PlayerSummary {
            name,
            team_index,
            winner: false,
        })
        .collect();

    let duration_seconds = duration_seconds(end_frame);
    let custom_map_surface = custom_map_surface(&raw);
    let known = raw.get("mode").and_then(Value::as_str) == Some(NATIONS_MODE);
    let nations = nations_game(&raw);
    let custom_map = custom_map_surface.as_deref().map(|surface| {
        let (digest, png) = SurfaceDigest::with_bytes(surface);
        // A replay that does not say it is a Nations game needs a close fit to be placed.
        let nation_cell = png.filter(|_| nations).and_then(|png| nations::nation_cell(&png, known));
        CustomMapDigest { hash: digest.hash, decoded: digest.decoded, nations, nation_cell }
    });

    Ok(ParsedReplay {
        summary: ReplaySummary {
            file_name,
            file_path: path.to_string_lossy().to_string(),
            version: raw
                .get("version")
                .and_then(Value::as_str)
                .map(str::to_string),
            mode: raw.get("mode").and_then(Value::as_str).map(str::to_string),
            team_size: replay_team_size(&raw),
            players,
            draw: result.as_ref().is_some_and(replay_result_is_draw),
            length: format_duration_seconds(duration_seconds),
            duration_seconds,
            thumbnail_data_url: None,
            thumbnail_key: None,
            modified,
            score_delta: None,
            event_label: None,
            map_key: None,
            map_label: None,
            hash: None,
        },
        result,
        map_id: replay_map_id(&raw),
        custom_map_surface,
        custom_map,
        has_map: raw.get("map").is_some(),
    })
}

/// The fields a replay summary needs. Replays are mostly per-frame orders
/// keyed by frame number; those are skipped without building values, and
/// only the highest frame number is kept.
struct ReplayHeader {
    fields: serde_json::Map<String, Value>,
    last_frame: f64,
}

impl<'de> Deserialize<'de> for ReplayHeader {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct HeaderVisitor;

        impl<'de> Visitor<'de> for HeaderVisitor {
            type Value = ReplayHeader;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a replay object")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<ReplayHeader, A::Error> {
                let mut fields = serde_json::Map::new();
                let mut last_frame = 0.0;
                while let Some(key) = map.next_key::<String>()? {
                    match key.as_str() {
                        "version" | "mode" | "player_usernames" | "result" | "end" | "map"
                        | "custom_map" => {
                            fields.insert(key, map.next_value::<Value>()?);
                        }
                        _ => {
                            if let Ok(frame) = key.parse::<f64>() {
                                last_frame = f64::max(last_frame, frame);
                            }
                            map.next_value::<IgnoredAny>()?;
                        }
                    }
                }
                Ok(ReplayHeader { fields, last_frame })
            }
        }

        deserializer.deserialize_map(HeaderVisitor)
    }
}

fn installed_map_catalog() -> InstalledMaps {
    InstalledMaps::read(game_install_candidates())
}

fn game_install_candidates() -> Vec<PathBuf> {
    game::content_dirs()
}

/// Installed game folders, used only to read official map images and sounds.
pub(crate) fn installed_game_dirs() -> Vec<PathBuf> {
    game_install_candidates().into_iter().filter(|root| root.join("assets").is_dir()).collect()
}

/// The game's mode for Nations games, whose maps are cut from the campaign's world map.
const NATIONS_MODE: &str = "world";

/// Whether a replay is a Nations game, as src/shared/nations.js (isNationsGame) tells:
/// it says so (mode "world"), or it is from a version that saved no mode (before 1.4)
/// and its map is one the game made rather than one drawn in the map editor. The editor
/// saves a "version" with its maps; the maps the game makes have none, and carry their
/// own "mode".
fn nations_game(raw: &Value) -> bool {
    match raw.get("mode").filter(|mode| !mode.is_null()) {
        Some(mode) => mode.as_str() == Some(NATIONS_MODE),
        None => raw.get("custom_map").filter(|map| map.is_object())
            .or_else(|| raw.get("map").filter(|map| map.is_object()))
            .and_then(Value::as_object)
            .is_some_and(|map| !map.contains_key("version") && map.contains_key("mode")),
    }
}

fn refresh_replay_map_label(replay: &mut ParsedReplay, maps: &InstalledMaps) {
    let surface = replay.custom_map.as_ref().map(CustomMapDigest::surface);
    replay.summary.event_label =
        maps.event_label_for(replay.map_id.as_deref(), surface.as_ref(), replay.has_map);
    let mut identity = maps.identity_for(replay.map_id.as_deref(), surface.as_ref());
    // A Nations map is its own kind of map, named by its cell on the world map, so
    // maps played near each other share a name. One that cannot be placed keeps its hash.
    let cell = replay.custom_map.as_ref().and_then(|map| map.nation_cell.as_ref());
    let nations = replay.custom_map.as_ref().is_some_and(|map| map.nations);
    if nations && replay.summary.event_label.as_deref() == Some("Custom") {
        replay.summary.event_label = Some("Nations".to_string());
        if let Some(cell) = cell {
            identity = Some((format!("nations:{cell}"), format!("Nations {cell}")));
        }
    }
    replay.summary.map_key = identity.as_ref().map(|(key, _)| key.clone());
    replay.summary.map_label = identity.map(|(_, label)| label);
}

#[cfg(test)]
fn replay_event_label(raw: &Value) -> Option<String> {
    InstalledMaps::default().event_label(
        replay_map_id(raw).as_deref(), custom_map_surface(raw).as_deref(), raw.get("map").is_some(),
    )
}

/// Every player with their team (side) index. Teams list their members
/// (`[[{username}, {username}], …]` in 2v2), so each teammate is a player of their own.
fn replay_players(raw: &Value) -> Vec<(usize, String)> {
    let mut players = Vec::new();
    let sides = raw.get("player_usernames").and_then(Value::as_array).cloned().unwrap_or_default();
    for (team, side) in sides.iter().take(MAX_TEAMS).enumerate() {
        let members = match side {
            Value::Array(members) if !members.is_empty() => members.iter().collect::<Vec<_>>(),
            _ => vec![side],
        };
        for member in members {
            let name = clean_player_name(&flatten_name(member), players.len());
            players.push((team, name));
        }
    }
    for team in sides.len().min(MAX_TEAMS)..2 {
        players.push((team, fallback_player_name(players.len())));
    }
    players
}

fn replay_team_size(raw: &Value) -> usize {
    raw.get("player_usernames")
        .and_then(Value::as_array)
        .map(|sides| {
            sides
                .iter()
                .map(|side| side.as_array().map_or(1, Vec::len))
                .max()
                .unwrap_or(1)
        })
        .unwrap_or(1)
        .max(1)
}

fn flatten_name(value: &Value) -> String {
    match value {
        Value::Array(values) => values
            .iter()
            .map(flatten_name)
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" / "),
        Value::Object(object) => ["username", "name", "display_name", "displayName"]
            .iter()
            .find_map(|key| object.get(*key).map(flatten_name))
            .filter(|part| !part.is_empty())
            .unwrap_or_default(),
        Value::String(text) => text.trim().to_string(),
        Value::Number(number) => number.to_string(),
        Value::Bool(flag) => flag.to_string(),
        Value::Null => String::new(),
    }
}

fn clean_player_name(name: &str, index: usize) -> String {
    let trimmed = name.trim();
    let without_badge = trimmed
        .rfind(" [")
        .filter(|_| trimmed.ends_with(']'))
        .map(|index| &trimmed[..index])
        .unwrap_or(trimmed)
        .trim();

    if without_badge.is_empty() {
        fallback_player_name(index)
    } else {
        without_badge.to_string()
    }
}

fn fallback_player_name(index: usize) -> String {
    format!("Player {}", index + 1)
}

/// Marks every player of the winning team.
fn mark_winner(players: &mut [PlayerSummary], winning_team: Option<usize>) {
    for player in players.iter_mut() {
        player.winner = winning_team == Some(player.team_index);
    }
}

fn replay_result_is_draw(result: &Value) -> bool {
    result.as_f64() == Some(0.5)
}

/// The winning team's index.
fn replay_winner_team(
    result: Option<&Value>,
    players: &[PlayerSummary],
    home_player: Option<&str>,
) -> Option<usize> {
    if let Some(result) = result {
        if replay_result_is_draw(result) {
            return None;
        }
        if let Some(index) = result_player_name_index(result, players) {
            return Some(index);
        }
        if let Some(index) = result_special_winner_index(result, players, home_player) {
            return Some(index);
        }
    }

    None
}

fn result_player_name_index(result: &Value, players: &[PlayerSummary]) -> Option<usize> {
    let text = result.as_str()?;
    let normalized = clean_player_name(text, 0).to_ascii_lowercase();

    players
        .iter()
        .find(|player| player.name.to_ascii_lowercase() == normalized)
        .map(|player| player.team_index)
}

fn result_special_winner_index(
    result: &Value,
    players: &[PlayerSummary],
    home_player: Option<&str>,
) -> Option<usize> {
    if let Some(flag) = result.as_bool() {
        return result_flag_winner_index(flag, players, home_player);
    }

    if result.is_number() {
        return match result.as_f64() {
            Some(1.0) => result_flag_winner_index(true, players, home_player),
            Some(0.0) => result_flag_winner_index(false, players, home_player),
            _ => None,
        };
    }

    let text = result.as_str()?;
    let index = text.parse::<i64>().ok()?;
    match index {
        1 => result_flag_winner_index(true, players, home_player),
        0 => result_flag_winner_index(false, players, home_player),
        _ => None,
    }
}

fn result_flag_winner_index(
    home_won: bool,
    players: &[PlayerSummary],
    home_player: Option<&str>,
) -> Option<usize> {
    if players.is_empty() {
        return None;
    }

    let home_team = home_team_index(players, home_player)?;

    if home_won {
        return Some(home_team);
    }

    // With two teams, the other one won.
    if team_count(players) == 2 {
        return players.iter().map(|player| player.team_index).find(|team| *team != home_team);
    }

    None
}

fn home_team_index(players: &[PlayerSummary], home_player: Option<&str>) -> Option<usize> {
    home_player.and_then(|home_player| {
        players
            .iter()
            .find(|player| player.name.eq_ignore_ascii_case(home_player))
            .map(|player| player.team_index)
    })
}

fn replay_end_frame(raw: &Value) -> f64 {
    raw.get("end").and_then(Value::as_f64).unwrap_or_else(|| {
        raw.as_object()
            .map(|object| {
                object
                    .keys()
                    .filter_map(|key| key.parse::<f64>().ok())
                    .fold(0.0, f64::max)
            })
            .unwrap_or(0.0)
    })
}

fn duration_seconds(frame: f64) -> u64 {
    (frame / FPS).floor().max(0.0) as u64
}

fn format_duration_seconds(total_seconds: u64) -> String {
    let minutes = total_seconds / 60;
    let seconds = total_seconds % 60;
    format!("{minutes:02}:{seconds:02}")
}

fn replay_map_id(raw: &Value) -> Option<String> {
    let map = raw.get("map")?;
    let id = match map {
        Value::String(text) => text.trim().to_string(),
        Value::Number(number) => number.to_string(),
        Value::Object(map) => map.get("path")?.as_str()?.trim().replace('\\', "/"),
        _ => return None,
    };

    (!id.is_empty() && id != "custom").then_some(id)
}

fn custom_map_surface(raw: &Value) -> Option<String> {
    raw.get("custom_map")
        .filter(|map| map.is_object())
        .or_else(|| raw.get("map").filter(|map| map.is_object()))
        .and_then(|custom_map| custom_map.get("map_surface"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|surface| !surface.is_empty())
        .map(ToOwned::to_owned)
}

fn thumbnail_source_for_replay(
    replay_dir: &Path,
    replay: &ParsedReplay,
) -> Option<(String, ReplayThumbnailSource)> {
    if let Some(custom) = replay.custom_map.as_ref() {
        // An embedded image that is not valid base64 has nothing to show.
        return custom.decoded.then(|| {
            (
                embedded_thumbnail_key(&custom.hash),
                ReplayThumbnailSource::Embedded(PathBuf::from(&replay.summary.file_path)),
            )
        });
    }

    let map_id = replay.map_id.as_deref()?;
    let game_root = replay_dir.parent()?;
    let path = map_image_path(game_root, map_id)?;
    let metadata = path.metadata().ok()?;
    let modified = metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_nanos();
    let key = format!("map-{}", sha256_text(&format!("{}:{}:{modified}", path_key(&path), metadata.len())));
    Some((key, ReplayThumbnailSource::File(path)))
}

fn map_image_path(game_root: &Path, map_id: &str) -> Option<PathBuf> {
    let map_id = replay_sim::deployments::geo_layout(map_id).and_then(|map| map["path"].as_str()).unwrap_or(map_id);
    let normalized = map_id.replace('\\', "/");
    if normalized.ends_with(".png") {
        // Replays are untrusted. Only relative map image paths within the game are allowed.
        if normalized.split('/').any(|part| part.is_empty() || part == "." || part == ".." || part.contains(':'))
            || !(normalized.starts_with("assets/") || normalized.starts_with("map_editor/")) {
            return None;
        }
        let root = game_root.canonicalize().ok()?;
        let path = root.join(normalized).canonicalize().ok()?;
        return (path.starts_with(&root) && path.is_file()).then_some(path);
    }
    if normalized.is_empty() || !normalized.chars().all(|c| c.is_ascii_digit()) { return None; }
    let file_name = format!("map{normalized}.png");
    let assets = game_root.join("assets");
    installed_maps::NUMBERED_MAP_FOLDERS.iter().map(|folder| assets.join(folder).join(&file_name))
        .chain([game_root.join("map_editor").join(format!("generated_map{normalized}.png"))])
        .find(|path| path.is_file())
}

#[cfg(test)]
fn map_image_data_url(game_root: &Path, map_id: &str) -> Option<String> {
    map_image_path(game_root, map_id).and_then(|path| png_data_url(&path))
}

fn system_time_to_secs(time: SystemTime) -> Option<u64> {
    time.duration_since(UNIX_EPOCH)
        .ok()
        .map(|duration| duration.as_secs())
}

fn launch_request_path(app: &AppHandle, launch_id: &str) -> Result<PathBuf, String> {
    if launch_id.is_empty()
        || !launch_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("Invalid launch id.".to_string());
    }
    let root = app_runtime_dir(app)?.join("replay-launches");
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    Ok(root.join(format!("{launch_id}.json")))
}

fn current_launch_request_path(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app_runtime_dir(app)?.join("replay-launches");
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    Ok(root.join("current.json"))
}

#[tauri::command]
fn recording_default_directory(app: AppHandle) -> Result<PathBuf, String> {
    let videos_dir = app
        .path()
        .video_dir()
        .map_err(|error| format!("The Videos folder is unavailable: {error}"))?;
    fs::create_dir_all(&videos_dir)
        .map_err(|error| format!("Could not prepare {}: {error}", videos_dir.display()))?;
    Ok(videos_dir)
}

#[tauri::command]
fn open_recording_output_directory(output_path: String) -> Result<bool, String> {
    let output_path = PathBuf::from(output_path);
    if !output_path.is_file() {
        return Err(format!(
            "Recorded video was not found: {}",
            output_path.display()
        ));
    }
    // Opens the folder in Explorer or Finder with the video selected.
    tauri_plugin_opener::reveal_item_in_dir(&output_path)
        .map_err(|error| format!("Could not open the folder of {}: {error}", output_path.display()))?;
    Ok(true)
}

#[tauri::command]
fn open_share_link(url: String) -> Result<bool, String> {
    // Only the replay player's own links, so the page cannot open anything else.
    if !url.starts_with("https://aexer0e.dev/wod-replay-player/") {
        return Err("That is not a replay link.".to_string());
    }
    tauri_plugin_opener::open_url(&url, None::<&str>)
        .map_err(|error| format!("Could not open the link: {error}"))?;
    Ok(true)
}

/// Runs `work` over `items` on a few threads, keeping the order of results.
fn parallel_map<T: Sync, R: Send>(
    items: &[T],
    work: impl Fn(&T) -> R + Sync,
    progress: impl Fn(usize) + Sync,
) -> Vec<R> {
    let threads = std::thread::available_parallelism()
        .map(|count| count.get())
        .unwrap_or(4)
        .clamp(1, 8)
        .min(items.len());
    if threads <= 1 {
        return items
            .iter()
            .enumerate()
            .map(|(index, item)| {
                let result = work(item);
                progress(index + 1);
                result
            })
            .collect();
    }
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let slots = items.iter().map(|_| Mutex::new(None)).collect::<Vec<_>>();
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| loop {
                let index = next.fetch_add(1, Ordering::Relaxed);
                let Some(item) = items.get(index) else { break };
                let result = work(item);
                if let Ok(mut slot) = slots[index].lock() {
                    *slot = Some(result);
                }
                progress(done.fetch_add(1, Ordering::Relaxed) + 1);
            });
        }
    });
    slots
        .into_iter()
        .map(|slot| slot.into_inner().ok().flatten().expect("every item is processed"))
        .collect()
}

/// Reports indexing progress to the replay browser, at most every 60 ms.
struct IndexProgress<'a> {
    app: &'a AppHandle,
    phase: &'static str,
    total: usize,
    last: Mutex<Option<Instant>>,
}

impl<'a> IndexProgress<'a> {
    // Small batches finish before a progress bar would be readable.
    const MIN_TOTAL: usize = 24;

    fn new(app: &'a AppHandle, phase: &'static str, total: usize) -> Self {
        let progress = Self { app, phase, total, last: Mutex::new(None) };
        progress.report(0);
        progress
    }

    fn report(&self, done: usize) {
        if self.total < Self::MIN_TOTAL {
            return;
        }
        let Ok(mut last) = self.last.lock() else { return };
        let now = Instant::now();
        if done != 0 && done != self.total && last.is_some_and(|last| now - last < Duration::from_millis(60)) {
            return;
        }
        *last = Some(now);
        let payload = json!({ "phase": self.phase, "done": done, "total": self.total });
        if let Ok(mut current) = self.app.state::<ReplayLibrary>().progress.lock() {
            *current = Some(payload.clone());
        }
        let _ = self.app.emit("replay-index-progress", payload);
    }
}

fn embedded_thumbnail_key(hash: &str) -> String {
    format!("custom-{hash}")
}

/// Writes an embedded map image to the thumbnail cache, named by its digest.
fn cache_embedded_map(thumbnail_dir: &Path, hash: &str, surface: &str) -> Result<PathBuf, String> {
    let destination = thumbnail_dir.join(format!("{}.png", embedded_thumbnail_key(hash)));
    if destination.is_file() {
        return Ok(destination);
    }
    let (_, bytes) = SurfaceDigest::with_bytes(surface);
    let bytes = bytes.ok_or_else(|| "Embedded map image is not valid base64.".to_string())?;
    thumbnails::write_atomically(&bytes, &destination)?;
    Ok(destination)
}

/// Hashes new replays in parallel; known replays reuse the hash from the index.
fn hash_unknown_candidates(app: &AppHandle, candidates: &mut [ReplayCandidate]) {
    let unknown = candidates
        .iter()
        .enumerate()
        .filter(|(_, candidate)| candidate.known_hash.is_none())
        .map(|(index, candidate)| (index, candidate.path.clone()))
        .collect::<Vec<_>>();
    if unknown.is_empty() {
        return;
    }
    let progress = IndexProgress::new(app, "hash", unknown.len());
    let hashes = parallel_map(&unknown, |(_, path)| sha256_file(path).ok(), |done| progress.report(done));
    for ((index, _), hash) in unknown.into_iter().zip(hashes) {
        // Unreadable files stay unhashed and are reported by the dedupe step.
        candidates[index].known_hash = hash;
    }
}

fn list_replays_impl(
    app: &AppHandle,
    offset: usize,
    limit: usize,
) -> Result<ReplayListPayload, String> {
    let library = app.state::<ReplayLibrary>();
    let mut index = library
        .index
        .lock()
        .map_err(|_| "The replay index is unavailable.".to_string())?;
    if offset == 0 && limit == 0 {
        let warm = library.warm.lock().ok().and_then(|mut warm| warm.take());
        if let Some((prepared, payload)) = warm {
            if prepared.elapsed() < WARM_LISTING_LIFETIME {
                return Ok(payload);
            }
        }
    }
    let result = list_replays_locked(app, &mut index, offset, limit);
    if let Ok(mut progress) = library.progress.lock() {
        *progress = None;
    }
    result
}

/// Indexes the library while the window loads, so its first listing is ready.
fn warm_replay_listing(app: &AppHandle) {
    let library = app.state::<ReplayLibrary>();
    let Ok(mut index) = library.index.lock() else { return };
    if index.is_some() {
        return;
    }
    let result = list_replays_locked(app, &mut index, 0, 0);
    if let Ok(mut progress) = library.progress.lock() {
        *progress = None;
    }
    match result {
        Ok(payload) => {
            if let Ok(mut warm) = library.warm.lock() {
                *warm = Some((Instant::now(), payload));
            }
        }
        Err(error) => eprintln!("{error}"),
    }
}

/// Forgets a prepared listing after the library changes.
fn discard_warm_listing(app: &AppHandle) {
    if let Ok(mut warm) = app.state::<ReplayLibrary>().warm.lock() {
        *warm = None;
    }
}

fn list_replays_locked(
    app: &AppHandle,
    index_slot: &mut Option<ReplayIndexStore>,
    offset: usize,
    limit: usize,
) -> Result<ReplayListPayload, String> {
    let index_path = replay_index_path(app)?;
    let index = index_slot.get_or_insert_with(|| load_replay_index(&index_path));
    let (mut candidates, backups) = collect_replay_candidates(app, index)?;
    hash_unknown_candidates(app, &mut candidates);
    let (candidates, dedupe_errors) = dedupe_replay_candidates_by_hash(candidates);
    for error in dedupe_errors {
        eprintln!("{error}");
    }
    if candidates.is_empty() {
        if let Ok(mut thumbnails) = app.state::<ReplayMediaCatalog>().thumbnails.lock() {
            thumbnails.clear();
        }
        return Ok(ReplayListPayload {
            replays: Vec::new(),
            total_candidates: 0,
            has_more: false,
            next_offset: None,
        });
    }

    let backup_dir = replay_backup_dir(app)?;
    let installed_maps = installed_map_catalog();
    let mut thumbnail_sources = HashMap::new();
    let offset = offset.min(candidates.len());
    let limit = if limit == 0 {
        // Frontend sends 0 for the "All" items-per-page option.
        candidates.len().saturating_sub(offset)
    } else {
        limit.clamp(1, MAX_REPLAY_PAGE_SIZE)
    };
    let page_end = offset.saturating_add(limit).min(candidates.len());
    let page = &candidates[offset..page_end];

    let mut parsed_page = page
        .iter()
        .map(|candidate| {
            index
                .entries
                .get(&path_key(&candidate.original_path))
                .and_then(|entry| parsed_replay_from_index(entry, candidate, &backups))
        })
        .collect::<Vec<_>>();
    let pending = parsed_page
        .iter()
        .enumerate()
        .filter(|(_, parsed)| parsed.is_none())
        .map(|(position, _)| position)
        .collect::<Vec<_>>();
    let index_changed = !pending.is_empty();
    if index_changed {
        let progress = IndexProgress::new(app, "parse", pending.len());
        let results = parallel_map(
            &pending,
            |&position| parse_replay_candidate(&page[position], &backup_dir, &backups),
            |done| progress.report(done),
        );
        for (position, result) in pending.into_iter().zip(results) {
            let candidate = &page[position];
            match result {
                Ok((parsed, entry)) => {
                    index.entries.insert(path_key(&candidate.original_path), entry);
                    parsed_page[position] = Some(parsed);
                }
                Err(error) => eprintln!("Skipping {}: {error}", candidate.path.display()),
            }
        }
    }

    // Replays on the same official map share one image lookup.
    let mut map_thumbnails: HashMap<(String, String), Option<(String, ReplayThumbnailSource)>> =
        HashMap::new();
    let mut parsed_replays = Vec::with_capacity(page.len());
    for (candidate, parsed) in page.iter().zip(parsed_page) {
        let Some(mut parsed) = parsed else { continue };
        refresh_replay_map_label(&mut parsed, &installed_maps);
        parsed.summary.score_delta = None;
        parsed.summary.thumbnail_data_url = None;
        parsed.summary.thumbnail_key = None;
        parsed.summary.hash = candidate.known_hash.clone();
        if let Some(replay_dir) = candidate.thumbnail_replay_dir.as_deref() {
            let thumbnail = match (parsed.custom_map.is_none(), parsed.map_id.as_ref()) {
                (true, Some(map_id)) => map_thumbnails
                    .entry((path_key(replay_dir), map_id.clone()))
                    .or_insert_with(|| thumbnail_source_for_replay(replay_dir, &parsed))
                    .clone(),
                _ => thumbnail_source_for_replay(replay_dir, &parsed),
            };
            if let Some((thumbnail_key, source)) = thumbnail {
                thumbnail_sources
                    .entry(thumbnail_key.clone())
                    .or_insert(source);
                parsed.summary.thumbnail_key = Some(thumbnail_key);
            }
        }
        parsed_replays.push(parsed);
    }

    if index_changed {
        write_replay_index(&index_path, index)?;
    }
    if let Ok(mut thumbnails) = app.state::<ReplayMediaCatalog>().thumbnails.lock() {
        *thumbnails = thumbnail_sources;
    }

    let home_candidates = home_player_candidates(&parsed_replays);
    let replays = parsed_replays
        .into_iter()
        .map(|mut parsed| {
            let home_player = replay_home_player(&parsed.summary.players, &home_candidates);
            parsed.summary.draw = parsed.result.as_ref().is_some_and(replay_result_is_draw);
            let winning_team = replay_winner_team(
                parsed.result.as_ref(),
                &parsed.summary.players,
                home_player.as_deref(),
            );
            mark_winner(&mut parsed.summary.players, winning_team);

            if let Some(home_player) = home_player.as_deref() {
                put_home_player_first(&mut parsed.summary.players, home_player);
            }

            parsed.summary
        })
        .collect::<Vec<_>>();

    Ok(ReplayListPayload {
        replays,
        total_candidates: candidates.len(),
        has_more: page_end < candidates.len(),
        next_offset: (page_end < candidates.len()).then_some(page_end),
    })
}

// The system's own save and folder dialogs, through the dialog plugin. Both block,
// so they are only called from blocking tasks.
fn select_replay_download_path(app: &AppHandle, default_file_name: &str) -> Result<Option<PathBuf>, String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .set_file_name(default_file_name)
        .add_filter("War of Dots replay", &["rep"])
        .blocking_save_file()
        .map(|path| path.into_path().map_err(|error| format!("Could not use the chosen file: {error}")))
        .transpose()
}

fn select_replay_download_directory(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .set_title("Choose where to save the selected War of Dots replays")
        .blocking_pick_folder()
        .map(|path| path.into_path().map_err(|error| format!("Could not use the chosen folder: {error}")))
        .transpose()
}

fn available_replay_download_path(directory: &Path, requested_name: &str) -> PathBuf {
    let requested = Path::new(requested_name)
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("replay.rep");
    let mut base = PathBuf::from(requested);
    if !base
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("rep"))
    {
        base.set_extension("rep");
    }
    let stem = base
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .unwrap_or("replay");
    let mut candidate = directory.join(&base);
    let mut suffix = 2;
    while candidate.exists() {
        candidate = directory.join(format!("{stem} ({suffix}).rep"));
        suffix += 1;
    }
    candidate
}

fn safe_replay_file_name(file_name: &str) -> Result<String, String> {
    let name = file_name.trim();
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.chars().any(|character| {
            character.is_control() || matches!(character, '<' | '>' | ':' | '"' | '|' | '?' | '*')
        })
        || name == "."
        || name == ".."
        || !name.to_ascii_lowercase().ends_with(".rep")
    {
        return Err("Replay filename must be a valid .rep filename.".to_string());
    }
    Ok(name.to_string())
}

fn replay_upload_destination(
    replay_dir: &Path,
    file_name: &str,
    hash: &str,
) -> Result<PathBuf, String> {
    let requested = replay_dir.join(file_name);
    if !requested.exists() || sha256_file(&requested).is_ok_and(|existing| existing == hash) {
        return Ok(requested);
    }

    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("replay");
    for suffix in 2..=10_000 {
        let candidate = replay_dir.join(format!("{stem} ({suffix}).rep"));
        if !candidate.exists() || sha256_file(&candidate).is_ok_and(|existing| existing == hash) {
            return Ok(candidate);
        }
    }
    Err(format!(
        "Could not find an available filename in {}.",
        replay_dir.display()
    ))
}

/// Saves a replay to the game's replay folder and backs it up, unless the folder
/// already holds the same file.
fn add_replay_bytes(
    app: &AppHandle,
    file_name: &str,
    bytes: Vec<u8>,
) -> Result<ReplayUploadResult, String> {
    let file_name = safe_replay_file_name(file_name)?;
    if bytes.is_empty() {
        return Err("Replay file is empty.".to_string());
    }

    let uploads_dir = app_runtime_dir(app)?.join("desktop-uploads");
    fs::create_dir_all(&uploads_dir).map_err(|error| error.to_string())?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_nanos();
    let upload_path = uploads_dir.join(format!("upload-{now}.rep"));
    fs::write(&upload_path, bytes)
        .map_err(|error| format!("Could not stage replay {}: {error}", upload_path.display()))?;

    let result = (|| {
        parse_replay(&upload_path)
            .map_err(|error| format!("{file_name} is not a valid replay: {error}"))?;
        let hash = sha256_file(&upload_path)?;
        let backup_path = backup_replay_file(&upload_path, &hash, &replay_backup_dir(app)?, None)?;
        let replay_dir = primary_replay_dir()?;
        let replay_path = replay_upload_destination(&replay_dir, &file_name, &hash)?;
        let already_added = replay_path.exists();
        if !already_added {
            fs::copy(&upload_path, &replay_path).map_err(|error| {
                format!(
                    "Could not save replay to {}: {error}",
                    replay_path.display()
                )
            })?;
        }

        Ok(ReplayUploadResult {
            file_name: candidate_file_name(&replay_path),
            replay_path: replay_path.to_string_lossy().to_string(),
            backup_path: backup_path.to_string_lossy().to_string(),
            already_added,
        })
    })();
    let _ = fs::remove_file(&upload_path);
    discard_warm_listing(app);
    result
}

fn upload_replay_impl(
    app: &AppHandle,
    file_name: String,
    replay_base64: String,
) -> Result<ReplayUploadResult, String> {
    let bytes = BASE64
        .decode(replay_base64.as_bytes())
        .map_err(|error| format!("Replay payload is not valid base64: {error}"))?;
    add_replay_bytes(app, &file_name, bytes)
}

#[tauri::command]
async fn upload_replay(
    app: AppHandle,
    file_name: String,
    replay_base64: String,
) -> Result<ReplayUploadResult, String> {
    tauri::async_runtime::spawn_blocking(move || upload_replay_impl(&app, file_name, replay_base64))
        .await
        .map_err(|error| format!("Replay upload task failed: {error}"))?
}

/// Adds a replay file dropped on the window.
fn add_replay_file_impl(app: &AppHandle, file_path: String) -> Result<ReplayUploadResult, String> {
    let path = PathBuf::from(&file_path);
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "Replay filename must be a valid .rep filename.".to_string())?;
    if !path.is_file() {
        return Err(format!("{file_name} is not a file."));
    }
    let bytes = fs::read(&path).map_err(|error| format!("Could not read {file_name}: {error}"))?;
    add_replay_bytes(app, file_name, bytes)
}

#[tauri::command]
async fn add_replay_file(app: AppHandle, file_path: String) -> Result<ReplayUploadResult, String> {
    tauri::async_runtime::spawn_blocking(move || add_replay_file_impl(&app, file_path))
        .await
        .map_err(|error| format!("Replay upload task failed: {error}"))?
}

/// A replay in the library as base64, for sharing it.
#[tauri::command]
async fn read_replay_file(file_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(&file_path);
        if !path.is_file() || !is_replay_file(&path) {
            return Err(format!("Replay file is not readable: {}", path.display()));
        }
        fs::read(&path)
            .map(|bytes| BASE64.encode(bytes))
            .map_err(|error| format!("Could not read {}: {error}", path.display()))
    })
    .await
    .map_err(|error| format!("Replay read task failed: {error}"))?
}

fn delete_replay_impl(app: &AppHandle, file_path: String) -> Result<usize, String> {
    let source_path = PathBuf::from(file_path);
    if !source_path.is_file() || !is_replay_file(&source_path) {
        return Err(format!(
            "Replay file is not readable: {}",
            source_path.display()
        ));
    }

    let backup_dir = replay_backup_dir(app)?;
    let backup_dir_key = path_key(&backup_dir);
    let mut managed_dirs = discover_replay_dirs();
    push_unique_path(&mut managed_dirs, backup_dir);
    let source_path = fs::canonicalize(&source_path).map_err(|error| {
        format!(
            "Could not resolve replay path {}: {error}",
            source_path.display()
        )
    })?;
    let is_managed = source_path.parent().is_some_and(|source_parent| {
        managed_dirs.iter().any(|directory| {
            fs::canonicalize(directory)
                .is_ok_and(|managed| path_key(&managed) == path_key(source_parent))
        })
    });
    if !is_managed {
        return Err("Replay is outside the managed game and backup folders.".to_string());
    }

    let hash = sha256_file(&source_path)?;
    let source_size = fs::metadata(&source_path).map_err(|error| error.to_string())?.len();
    let mut targets = Vec::new();
    for directory in &managed_dirs {
        let Ok(entries) = fs::read_dir(directory) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            // Only same-size files can be copies, which spares hashing the library.
            if is_replay_file(&path)
                && entry.metadata().is_ok_and(|metadata| metadata.is_file() && metadata.len() == source_size)
                && sha256_file(&path).is_ok_and(|candidate_hash| candidate_hash == hash)
            {
                let is_backup = path
                    .parent()
                    .is_some_and(|parent| path_key(parent) == backup_dir_key);
                targets.push((path, is_backup));
            }
        }
    }
    if targets.is_empty() {
        return Err("No managed copies of this replay were found.".to_string());
    }

    let mut deleted = 0;
    let mut failures = Vec::new();
    for (target, is_backup) in targets {
        if is_backup && !failures.is_empty() {
            continue;
        }
        match fs::remove_file(&target) {
            Ok(()) => deleted += 1,
            Err(error) => failures.push(format!("{}: {error}", target.display())),
        }
    }

    if !failures.is_empty() {
        return Err(format!(
            "Deleted {deleted} replay copies, but could not delete:\n{}",
            failures.join("\n")
        ));
    }

    discard_warm_listing(app);
    let library = app.state::<ReplayLibrary>();
    let mut index = library
        .index
        .lock()
        .map_err(|_| "The replay index is unavailable.".to_string())?;
    let index_path = replay_index_path(app)?;
    let index = index.get_or_insert_with(|| load_replay_index(&index_path));
    let previous_entry_count = index.entries.len();
    index.entries.retain(|_, entry| entry.hash != hash);
    if index.entries.len() != previous_entry_count {
        write_replay_index(&index_path, index)?;
    }
    Ok(deleted)
}

#[tauri::command]
async fn delete_replay(app: AppHandle, file_path: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || delete_replay_impl(&app, file_path))
        .await
        .map_err(|error| format!("Replay deletion task failed: {error}"))?
}

#[tauri::command]
async fn download_replay(app: AppHandle, file_path: String, file_name: String) -> Result<bool, String> {
    let source_path = PathBuf::from(file_path);
    if !source_path.is_file() || !is_replay_file(&source_path) {
        return Err(format!(
            "Replay file is not readable: {}",
            source_path.display()
        ));
    }

    tauri::async_runtime::spawn_blocking(move || {
        let Some(mut destination_path) = select_replay_download_path(&app, &file_name)? else {
            return Ok(false);
        };
        if !destination_path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("rep"))
        {
            destination_path.set_extension("rep");
        }
        fs::copy(&source_path, &destination_path).map_err(|error| {
            format!(
                "Could not save replay to {}: {error}",
                destination_path.display()
            )
        })?;
        Ok(true)
    })
    .await
    .map_err(|error| format!("Replay download task failed: {error}"))?
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReplayDownloadRequest {
    file_path: String,
    file_name: String,
}

#[tauri::command]
async fn download_replays(app: AppHandle, replays: Vec<ReplayDownloadRequest>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if replays.is_empty() {
            return Ok(0);
        }
        let mut sources = Vec::with_capacity(replays.len());
        for replay in replays {
            let source_path = PathBuf::from(&replay.file_path);
            if !source_path.is_file() || !is_replay_file(&source_path) {
                return Err(format!(
                    "Replay file is not readable: {}",
                    source_path.display()
                ));
            }
            sources.push((source_path, replay.file_name));
        }

        let Some(destination_dir) = select_replay_download_directory(&app)? else {
            return Ok(0);
        };
        if !destination_dir.is_dir() {
            return Err(format!(
                "Replay destination is not a folder: {}",
                destination_dir.display()
            ));
        }

        let mut saved = 0;
        for (source_path, file_name) in sources {
            let destination_path = available_replay_download_path(&destination_dir, &file_name);
            fs::copy(&source_path, &destination_path).map_err(|error| {
                format!(
                    "Saved {saved} replays, but could not save {}: {error}",
                    destination_path.display()
                )
            })?;
            saved += 1;
        }
        Ok(saved)
    })
    .await
    .map_err(|error| format!("Replay download task failed: {error}"))?
}

#[tauri::command]
async fn list_replays(
    app: AppHandle,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<ReplayListPayload, String> {
    let offset = offset.unwrap_or(0);
    let limit = limit.unwrap_or(DEFAULT_REPLAY_PAGE_SIZE);
    tauri::async_runtime::spawn_blocking(move || list_replays_impl(&app, offset, limit))
        .await
        .map_err(|error| format!("Replay loading task failed: {error}"))?
}

/// An embedded map's thumbnail, read from its replay the first time a card
/// needs it. Only the requested size is written.
fn embedded_thumbnail_path(thumbnail_dir: &Path, key: &str, replay_path: &Path, small: bool) -> Result<PathBuf, String> {
    let full = thumbnail_dir.join(format!("{key}.png"));
    let small_path = thumbnail_dir.join(format!("{key}.small.png"));
    let wanted = if small { &small_path } else { &full };
    if wanted.is_file() {
        return Ok(wanted.clone());
    }
    if small && full.is_file() {
        return small_thumbnail_path(&full);
    }
    let surface = parse_replay(replay_path)?
        .custom_map_surface
        .ok_or_else(|| format!("{} has no embedded map.", replay_path.display()))?;
    let hash = key.strip_prefix("custom-").unwrap_or(key);
    if !small {
        return cache_embedded_map(thumbnail_dir, hash, &surface);
    }
    let (_, png) = SurfaceDigest::with_bytes(&surface);
    let png = png.ok_or_else(|| "Embedded map image is not valid base64.".to_string())?;
    thumbnails::write_small_png(&png, &small_path)?;
    Ok(small_path)
}

/// The downscaled copy for small replay cards, made once next to the image.
fn small_thumbnail_path(full: &Path) -> Result<PathBuf, String> {
    let stem = full.file_stem().and_then(|stem| stem.to_str()).unwrap_or("thumbnail");
    let small = full.with_file_name(format!("{stem}.small.png"));
    if !small.is_file() {
        thumbnails::write_small_variant(full, &small)?;
    }
    Ok(small)
}

fn replay_thumbnail_paths_impl(
    app: &AppHandle,
    thumbnail_keys: Vec<String>,
    small: bool,
) -> Result<Vec<ReplayThumbnailPath>, String> {
    let keys = thumbnail_keys
        .into_iter()
        .filter(|key| {
            key.len() <= 80
                && key.chars().all(|character| {
                    character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
                })
        })
        .take(32)
        .collect::<Vec<_>>();
    let sources = {
        let catalog = app.state::<ReplayMediaCatalog>();
        let guard = catalog
            .thumbnails
            .lock()
            .map_err(|_| "Replay thumbnail catalog is unavailable.".to_string())?;
        keys.iter()
            .filter_map(|key| guard.get(key).cloned().map(|source| (key.clone(), source)))
            .collect::<Vec<_>>()
    };
    let thumbnail_dir = media_cache_dir(app, REPLAY_THUMBNAIL_CACHE)?;

    let results = parallel_map(
        &sources,
        |(thumbnail_key, source)| -> Result<ReplayThumbnailPath, String> {
            let path = match source {
                ReplayThumbnailSource::Embedded(replay) => {
                    embedded_thumbnail_path(&thumbnail_dir, thumbnail_key, replay, small)?
                }
                ReplayThumbnailSource::File(path) => {
                    let full = cache_media_file(app, REPLAY_THUMBNAIL_CACHE, path)?;
                    if small { small_thumbnail_path(&full)? } else { full }
                }
            };
            let bytes = fs::read(&path).map_err(|error| error.to_string())?;
            Ok(ReplayThumbnailPath {
                thumbnail_key: thumbnail_key.clone(),
                file_path: path.to_string_lossy().to_string(),
                data_url: format!("data:image/png;base64,{}", BASE64.encode(bytes)),
            })
        },
        |_| {},
    );
    // One unreadable map keeps its card's fallback image; the others still load.
    Ok(results
        .into_iter()
        .filter_map(|result| result.map_err(|error| eprintln!("{error}")).ok())
        .collect())
}

#[tauri::command]
async fn replay_thumbnail_paths(
    app: AppHandle,
    thumbnail_keys: Vec<String>,
    variant: Option<String>,
) -> Result<Vec<ReplayThumbnailPath>, String> {
    let small = variant.as_deref() == Some("small");
    tauri::async_runtime::spawn_blocking(move || replay_thumbnail_paths_impl(&app, thumbnail_keys, small))
        .await
        .map_err(|error| format!("Replay thumbnail task failed: {error}"))?
}

#[tauri::command]
fn replay_index_progress(app: AppHandle) -> Option<Value> {
    app.state::<ReplayLibrary>().progress.lock().ok().and_then(|progress| progress.clone())
}

fn map_store(app: &AppHandle) -> Result<maps::MapStore, String> {
    maps::MapStore::new(app_runtime_dir(app)?.join("map-drafts"), discover_map_editor_dirs())
}

#[tauri::command]
async fn list_maps(app: AppHandle) -> Result<Vec<GameMapRecord>, String> {
    tauri::async_runtime::spawn_blocking(move || map_store(&app)?.list())
        .await.map_err(|error| format!("Map loading task failed: {error}"))?
}

#[tauri::command]
fn read_map(app: AppHandle, file_name: String) -> Result<GameMapRecord, String> {
    map_store(&app)?.read(&file_name)
}

#[tauri::command]
fn save_map(app: AppHandle, file_name: String, data: Value) -> Result<GameMapRecord, String> {
    map_store(&app)?.save(&file_name, data)
}

/// A new map whose terrain is `width` pixels wide: 960 (the default), 1920 or 3840.
#[tauri::command]
fn create_map(app: AppHandle, name: String, teams: Option<usize>, width: Option<u32>) -> Result<GameMapRecord, String> {
    map_store(&app)?.create(&name, teams.unwrap_or(2), width.unwrap_or(960))
}

/// Gives a map a new name, which is its file name. The record's id can change.
#[tauri::command]
fn rename_map(app: AppHandle, file_name: String, name: String, data: Option<Value>) -> Result<GameMapRecord, String> {
    map_store(&app)?.rename(&file_name, &name, data)
}

/// A copy of a map in the game, named "<name> copy".
#[tauri::command]
fn duplicate_map(app: AppHandle, file_name: String) -> Result<GameMapRecord, String> {
    map_store(&app)?.duplicate(&file_name)
}

/// Adds a map file from elsewhere (gzip JSON, or plain JSON) to the game.
#[tauri::command]
async fn import_map_file(app: AppHandle, file_name: String, map_base64: String) -> Result<GameMapRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = BASE64.decode(map_base64.trim()).map_err(|error| format!("Could not read {file_name}: {error}"))?;
        let data = replay_sim::replay::parse_replay_bytes(&bytes)
            .map_err(|_| format!("{file_name} is not a War of Dots map."))?;
        let stem = file_name.rsplit_once('.').map_or(file_name.as_str(), |(stem, _)| stem);
        map_store(&app)?.import(stem, data)
    })
    .await
    .map_err(|error| format!("Map import task failed: {error}"))?
}

/// The map a replay in the library was played on, for its card in the import
/// dialog: the map in the game's format, its terrain size and the match mode.
#[tauri::command]
async fn replay_map_preview(file_path: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(&file_path);
        if !path.is_file() || !is_replay_file(&path) {
            return Err(format!("Replay file is not readable: {}", path.display()));
        }
        let bytes = fs::read(&path).map_err(|error| format!("Could not read {}: {error}", path.display()))?;
        let mode = replay_sim::replay::parse_replay_bytes(&bytes)?.get("mode").and_then(Value::as_str).unwrap_or("").to_string();
        let game_root = game::content_dirs().into_iter().next();
        let data = replay_map::map_from_replay(&bytes, game_root.as_deref(), &discover_replay_dirs())?;
        let (width, height) = map_dimensions(&data);
        Ok(json!({ "data": data, "width": width, "height": height, "mode": mode }))
    })
    .await
    .map_err(|error| format!("Map preview task failed: {error}"))?
}

/// Adds the map a replay was played on to the game: a replay in the library
/// (`file_path`) or one the person chose (`replay_base64`).
#[tauri::command]
async fn import_map_from_replay(app: AppHandle, name: String, file_path: Option<String>, replay_base64: Option<String>) -> Result<GameMapRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = match (file_path, replay_base64) {
            (Some(path), _) => {
                let path = PathBuf::from(path);
                if !path.is_file() || !is_replay_file(&path) {
                    return Err(format!("Replay file is not readable: {}", path.display()));
                }
                fs::read(&path).map_err(|error| format!("Could not read {}: {error}", path.display()))?
            }
            (None, Some(encoded)) => BASE64.decode(encoded.trim()).map_err(|error| format!("Could not read the replay: {error}"))?,
            (None, None) => return Err("Choose a replay first.".into()),
        };
        let game_root = game::content_dirs().into_iter().next();
        let data = replay_map::map_from_replay(&bytes, game_root.as_deref(), &discover_replay_dirs())?;
        map_store(&app)?.import(&name, data)
    })
    .await
    .map_err(|error| format!("Map import task failed: {error}"))?
}

#[tauri::command]
fn delete_maps(app: AppHandle, file_names: Vec<String>) -> Result<Vec<String>, String> {
    map_store(&app)?.delete(&file_names)
}

#[tauri::command]
fn leaderboard_identity() -> Option<String> {
    for root in game::content_dirs() {
        // Read settings locally and return only the account name. Passwords never cross IPC.
        let Ok(file) = File::open(root.join("config.txt")) else { continue; };
        let mut text = String::new();
        if GzDecoder::new(file).take(1024 * 1024).read_to_string(&mut text).is_err() { continue; }
        let Ok(config) = serde_json::from_str::<Value>(&text) else { continue; };
        if let Some(name) = config.get("login").and_then(|login| login.get("username")).and_then(Value::as_str) {
            let name = name.trim();
            if !name.is_empty() && name.chars().count() <= 100 { return Some(name.to_owned()); }
        }
    }
    None
}

#[tauri::command]
fn replay_launch_request(app: AppHandle, launch_id: String) -> Result<ReplayLaunchRequest, String> {
    let path = launch_request_path(&app, &launch_id)?;
    let text = fs::read_to_string(&path).map_err(|error| {
        format!(
            "Could not read replay launch request {}: {error}",
            path.display()
        )
    })?;
    serde_json::from_str(&text).map_err(|error| {
        format!(
            "Replay launch request {} is invalid: {error}",
            path.display()
        )
    })
}

#[tauri::command]
fn current_replay_launch_request(app: AppHandle) -> Result<ReplayLaunchRequest, String> {
    let path = current_launch_request_path(&app)?;
    let text = fs::read_to_string(&path).map_err(|error| {
        format!(
            "Could not read current replay launch request {}: {error}",
            path.display()
        )
    })?;
    serde_json::from_str(&text).map_err(|error| {
        format!(
            "Current replay launch request {} is invalid: {error}",
            path.display()
        )
    })
}

#[tauri::command]
async fn open_replay_window(
    app: AppHandle,
    file_name: String,
    file_path: String,
) -> Result<String, String> {
    let replay_path = PathBuf::from(&file_path);
    let simulated = replay_path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("repsim") || extension.eq_ignore_ascii_case("jsonl")
        });
    if !replay_path.is_file() || (!is_replay_file(&replay_path) && !simulated) {
        return Err(format!(
            "Replay file is not readable: {}",
            replay_path.display()
        ));
    }

    let launch_id = format!(
        "{}-{}",
        process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_nanos()
    );
    let request = ReplayLaunchRequest {
        file_name: if file_name.trim().is_empty() {
            replay_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("replay.rep")
                .to_string()
        } else {
            file_name
        },
        file_path: replay_path.to_string_lossy().to_string(),
    };
    let request_path = launch_request_path(&app, &launch_id)?;
    let request_json = serde_json::to_string_pretty(&request).map_err(|error| error.to_string())?;
    fs::write(&request_path, request_json).map_err(|error| error.to_string())?;
    let current_path = current_launch_request_path(&app)?;
    let current_json = serde_json::to_string_pretty(&request).map_err(|error| error.to_string())?;
    fs::write(&current_path, current_json).map_err(|error| error.to_string())?;

    let label = format!("replay-player-{launch_id}");
    let title = format!("More of Dots - {}", request.file_name);
    let window = WebviewWindowBuilder::new(
        &app,
        label.clone(),
        WebviewUrl::App(format!("player.html?launch={launch_id}").into()),
    )
    .title(&title)
    .inner_size(REPLAY_PLAYER_WIDTH, REPLAY_PLAYER_HEIGHT)
    .min_inner_size(720.0, 520.0)
    .theme(Some(tauri::Theme::Dark))
    .additional_browser_args("--autoplay-policy=no-user-gesture-required --disk-cache-size=16777216 --media-cache-size=8388608 --disable-gpu-shader-disk-cache")
    .visible(true)
    .focused(true)
    .build()
    .map_err(|error| error.to_string())?;

    let player_app = app.clone();
    let player_label = label.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            player_app
                .state::<player::PlayerSessions>()
                .close(&player_label);
        }
    });

    window
        .set_title(&title)
        .map_err(|error| error.to_string())?;
    window
        .set_size(LogicalSize::new(REPLAY_PLAYER_WIDTH, REPLAY_PLAYER_HEIGHT))
        .map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    Ok(label)
}

/// Whether the map editor has changes that are not saved. Closing the main
/// window then asks the page what to do instead of quitting.
#[derive(Default)]
struct UnsavedMap(std::sync::atomic::AtomicBool);

#[tauri::command]
fn map_editor_unsaved(app: AppHandle, unsaved: bool) {
    app.state::<UnsavedMap>().0.store(unsaved, std::sync::atomic::Ordering::Relaxed);
}

/// Quits after the page has dealt with unsaved map changes.
#[tauri::command]
fn quit_app(app: AppHandle) {
    app.state::<player::PlayerSessions>().close_all();
    app.state::<export::VideoExports>().cancel_all();
    app.exit(0);
}

/// The replay a command line asks to open: `--replay <path>`, or a file as the first
/// argument. `args` leaves out the program itself; paths may be relative to `cwd`.
fn requested_replay(args: &[String], cwd: &Path) -> Option<String> {
    args.iter()
        .position(|arg| arg == "--replay")
        .and_then(|index| args.get(index + 1))
        .or_else(|| args.first().filter(|path| cwd.join(path).is_file()))
        .map(|path| cwd.join(path).to_string_lossy().into_owned())
}

#[cfg(not(test))]
fn open_requested_replay(app: &AppHandle, args: &[String], cwd: &Path) {
    let Some(path) = requested_replay(args, cwd) else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = open_replay_window(app, String::new(), path).await {
            eprintln!("{error}");
        }
    });
}

#[cfg(not(test))]
pub fn run() {
    tauri::Builder::default()
        // First, so that starting the app again hands over to the open window and quits.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            open_requested_replay(app, args.get(1..).unwrap_or_default(), Path::new(&cwd));
        }))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ReplayMediaCatalog::default())
        .manage(ReplayLibrary::default())
        .manage(player::PlayerSessions::default())
        .manage(export::VideoExports::default())
        .manage(UnsavedMap::default())
        .setup(|app| {
            let local = app.path().app_cache_dir()?;
            let storage = match storage::AppStorage::new(local) {
                Ok(storage) => storage,
                // Such as an earlier version, which does not hand over, still running.
                Err(error) => {
                    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.hide();
                    }
                    let handle = app.handle().clone();
                    app.dialog().message(error).title("More of Dots").kind(MessageDialogKind::Error).show(move |_| handle.exit(1));
                    return Ok(());
                }
            };
            let data = app_runtime_dir(app.handle())?;
            std::thread::spawn(move || storage::remove_probes(&data));
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(10));
                storage.maintain();
            });
            let warm_app = app.handle().clone();
            std::thread::spawn(move || warm_replay_listing(&warm_app));
            if let Some(window) = app.get_webview_window("main") {
                let app_handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        if app_handle.state::<UnsavedMap>().0.load(std::sync::atomic::Ordering::Relaxed) {
                            // The map editor asks to save or discard, then calls quit_app.
                            let _ = app_handle.emit_to("main", "map-editor-close-requested", ());
                            return;
                        }
                        quit_app(app_handle.clone());
                    }
                });
            }
            let args: Vec<String> = env::args().skip(1).collect();
            open_requested_replay(app.handle(), &args, &env::current_dir().unwrap_or_default());
            if let Some(window) = app.get_webview_window(REPLAY_PLAYER_LABEL) {
                let player_window = window.clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = player_window.hide();
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            recording_default_directory,
            open_recording_output_directory,
            open_share_link,
            list_replays,
            replay_thumbnail_paths,
            troops::replay_troop_lines,
            troops::replay_troop_store,
            replay_index_progress,
            upload_replay,
            add_replay_file,
            read_replay_file,
            delete_replay,
            download_replay,
            download_replays,
            list_maps,
            read_map,
            save_map,
            create_map,
            rename_map,
            duplicate_map,
            import_map_file,
            import_map_from_replay,
            replay_map_preview,
            map_editor_unsaved,
            quit_app,
            delete_maps,
            leaderboard_identity,
            replay_launch_request,
            current_replay_launch_request,
            open_replay_window,
            player::open_replay,
            player::replay_chunk,
            player::render_frame,
            export::export_replay_videos,
            export::cancel_replay_exports,
            player::replay_progress,
            player::game_audio,
            player::player_debug_options,
            player::save_player_snapshot,
            player::save_player_diagnostics
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_line_names_the_replay_to_open() {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("match.rep"), "{}").unwrap();
        let requested = |args: &[&str]| requested_replay(&args.iter().map(|arg| arg.to_string()).collect::<Vec<_>>(), folder.path());
        let path = folder.path().join("match.rep").to_string_lossy().into_owned();
        assert_eq!(requested(&["match.rep"]), Some(path.clone()));
        assert_eq!(requested(&["--replay", &path]), Some(path));
        assert_eq!(requested(&["missing.rep"]), None);
        assert_eq!(requested(&[]), None);
    }

    #[test]
    fn draw_result_suppresses_all_winner_detection() {
        let players = vec![
            PlayerSummary {
                name: "Player 1".to_string(),
                team_index: 0,
                winner: false,
            },
            PlayerSummary {
                name: "Player 2".to_string(),
                team_index: 1,
                winner: false,
            },
        ];
        let result = json!(0.5);

        assert!(replay_result_is_draw(&result));
        assert_eq!(replay_winner_team(Some(&result), &players, None), None);
    }

    #[test]
    fn flatten_name_reads_new_player_objects() {
        let value = json!([
            [
                {
                    "username": "thesavvyy",
                    "title": "Veteran"
                }
            ],
            [
                {
                    "username": "aexer0e",
                    "title": "Friend"
                }
            ]
        ]);

        let names = value
            .as_array()
            .unwrap()
            .iter()
            .enumerate()
            .map(|(index, name)| clean_player_name(&flatten_name(name), index))
            .collect::<Vec<_>>();

        assert_eq!(names, vec!["thesavvyy", "aexer0e"]);
    }

    #[test]
    fn free_for_alls_keep_all_ten_players() {
        let sides: Vec<_> = (0..10).map(|i| json!([{ "username": format!("p{i}") }])).collect();
        let players = replay_players(&json!({ "mode": "classic", "player_usernames": sides }));
        assert_eq!(players.len(), 10);
        assert_eq!(players[9], (9, "p9".to_string()));
    }

    #[test]
    fn two_versus_two_replays_report_two_players_per_side() {
        let raw = json!({
            "mode": "2v2",
            "player_usernames": [
                [{ "username": "a" }, { "username": "b" }],
                [{ "username": "c" }, { "username": "d" }]
            ]
        });
        assert_eq!(replay_team_size(&raw), 2);
        let players: Vec<_> = replay_players(&raw)
            .into_iter()
            .map(|(team_index, name)| PlayerSummary { name, team_index, winner: false })
            .collect();
        let names = |players: &[PlayerSummary]| {
            players.iter().map(|p| format!("{}{}", p.team_index, p.name)).collect::<Vec<_>>()
        };
        assert_eq!(names(&players), ["0a", "0b", "1c", "1d"], "each teammate is a player");
        // The home player's team won: both teammates win, and that team is listed first.
        let candidates = vec![HomePlayerCandidate { normalized_name: "d".into(), replay_count: 3, first_seen: 0 }];
        let home = replay_home_player(&players, &candidates);
        assert_eq!(home.as_deref(), Some("d"));
        let mut players = players;
        let winning_team = replay_winner_team(Some(&json!(1)), &players, home.as_deref());
        mark_winner(&mut players, winning_team);
        put_home_player_first(&mut players, "d");
        assert_eq!(names(&players), ["1d", "1c", "0a", "0b"]);
        assert_eq!(players.iter().map(|p| p.winner).collect::<Vec<_>>(), [true, true, false, false]);
        let winning_team = replay_winner_team(Some(&json!(0)), &players, Some("d"));
        mark_winner(&mut players, winning_team);
        assert!(players[2].winner && players[3].winner && !players[0].winner, "a loss means the other team won");
        assert_eq!(replay_team_size(&json!({ "player_usernames": [[{ "username": "a" }], [{ "username": "b" }]] })), 1);
    }

    #[test]
    fn custom_map_surface_reads_new_map_location() {
        let raw = json!({
            "custom_map": null,
            "map": {
                "version": null,
                "map_surface": "iVBORw0KGgo="
            },
            "player_usernames": []
        });

        assert_eq!(custom_map_surface(&raw), Some("iVBORw0KGgo=".to_string()));
        assert_eq!(replay_map_id(&raw), None);
    }

    #[test]
    fn replay_summary_uses_a_thumbnail_key_without_embedding_image_data() {
        let mut replay = ParsedReplay {
            summary: ReplaySummary {
                file_name: "match.rep".to_string(),
                file_path: r"C:\replays\match.rep".to_string(),
                version: Some("1.2.18.3".to_string()),
                mode: None,
                team_size: 1,
                players: Vec::new(),
                draw: false,
                length: "0:00".to_string(),
                duration_seconds: 0,
                thumbnail_data_url: None,
                thumbnail_key: None,
                modified: 123,
                score_delta: None,
                event_label: None,
                map_key: None,
                map_label: None,
                hash: None,
            },
            result: None,
            map_id: None,
            custom_map_surface: None,
            custom_map: Some(CustomMapDigest { hash: "abc123".to_string(), decoded: true, nations: false, nation_cell: None }),
            has_map: true,
        };

        let (thumbnail_key, source) =
            thumbnail_source_for_replay(Path::new(r"C:\replays"), &replay).unwrap();
        assert_eq!(thumbnail_key, "custom-abc123");
        assert!(matches!(source, ReplayThumbnailSource::Embedded(path) if path == Path::new(r"C:\replays\match.rep")));

        replay.custom_map.as_mut().unwrap().decoded = false;
        assert!(thumbnail_source_for_replay(Path::new(r"C:\replays"), &replay).is_none());
        replay.custom_map.as_mut().unwrap().decoded = true;

        replay.summary.thumbnail_key = Some(thumbnail_key.clone());
        let serialized = serde_json::to_value(&replay.summary).unwrap();
        assert_eq!(serialized["thumbnailKey"], thumbnail_key);
        assert!(serialized.get("thumbnailDataUrl").is_none());
    }

    #[test]
    fn replay_header_skips_frames_and_keeps_summary_fields() {
        let root = tempfile::tempdir().unwrap();
        let surface = BASE64.encode(b"custom image");
        let replay = json!({
            "version": "1.4.1",
            "mode": "1v1",
            "player_usernames": [{"username": "ann"}, {"username": "bob [x]"}],
            "result": "ann",
            "0": [[1, 2, 3]],
            "3600": {"orders": [1, 2]},
            "120": [],
            "map": {"map_surface": surface, "infantry": [[[1, 2]]]}
        });
        let path = root.path().join("match.rep");
        let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(&serde_json::to_vec(&replay).unwrap()).unwrap();
        fs::write(&path, encoder.finish().unwrap()).unwrap();

        let parsed = parse_replay(&path).unwrap();
        assert_eq!(parsed.summary.duration_seconds, 120);
        assert_eq!(parsed.summary.mode.as_deref(), Some("1v1"));
        let names = parsed.summary.players.iter().map(|player| player.name.as_str()).collect::<Vec<_>>();
        assert_eq!(names, ["ann", "bob"]);
        assert_eq!(parsed.result, Some(json!("ann")));
        assert_eq!(parsed.custom_map_surface.as_deref(), Some(surface.as_str()));
        let digest = parsed.custom_map.as_ref().unwrap();
        assert_eq!(digest.surface(), SurfaceDigest::of(&surface));
        assert!(digest.decoded);
        // The embedded image itself is never written to the index.
        let stored = serde_json::to_value(&parsed).unwrap();
        assert!(stored.get("custom_map_surface").is_none());

        fs::write(&path, br#"{"end": 90, "5000": []}"#).unwrap();
        assert_eq!(parse_replay(&path).unwrap().summary.duration_seconds, 3);

        // Since 1.5.3 the end and result are the match's last event.
        fs::write(&path, br#"{"version": "1.5.3", "map": "36", "180": {"type": "update", "content": {"orders": [{"index": 1, "path": []}]}}, "2732": {"type": "match_over", "content": {"result": 1}}}"#).unwrap();
        let events = parse_replay(&path).unwrap();
        assert_eq!((events.summary.duration_seconds, events.result), (91, Some(json!(1))));

        // Indexing must not reject numbered maps before the engine resolves them.
        fs::write(&path, br#"{"map": "13", "mode": "2v2"}"#).unwrap();
        let numbered = parse_replay(&path).unwrap();
        assert!(serde_json::to_value(&numbered.summary).unwrap().get("playable").is_none());
        assert_eq!(numbered.map_id.as_deref(), Some("13"));
        fs::write(&path, br#"{"map": "custom", "custom_map": {"map_surface": "YWJj"}}"#).unwrap();
        assert!(parse_replay(&path).is_ok());
        // Existing indexes may contain the retired false flag. Discard it without
        // requiring users to clear their library or re-import their recordings.
        let mut cached = serde_json::to_value(&numbered).unwrap();
        cached["summary"]["playable"] = json!(false);
        let restored: ParsedReplay = serde_json::from_value(cached).unwrap();
        assert_eq!(restored.map_id.as_deref(), Some("13"));
        assert!(serde_json::to_value(restored).unwrap()["summary"].get("playable").is_none());
    }

    #[test]
    fn embedded_maps_are_cached_once_by_digest() {
        let root = tempfile::tempdir().unwrap();
        let surface = format!("data:image/png;base64,{}", BASE64.encode(b"png bytes"));
        let digest = SurfaceDigest::of(&surface);
        let first = cache_embedded_map(root.path(), &digest.hash, &surface).unwrap();
        let second = cache_embedded_map(root.path(), &digest.hash, &surface).unwrap();
        assert_eq!(first, second);
        assert_eq!(fs::read(&first).unwrap(), b"png bytes");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
        assert!(cache_embedded_map(root.path(), "other", "not base64!").is_err());
    }

    #[test]
    fn parallel_map_keeps_order_and_reports_every_item() {
        let items = (0..200).collect::<Vec<_>>();
        let reported = AtomicUsize::new(0);
        let doubled = parallel_map(&items, |value| value * 2, |_| {
            reported.fetch_add(1, Ordering::Relaxed);
        });
        assert_eq!(doubled, items.iter().map(|value| value * 2).collect::<Vec<_>>());
        assert_eq!(reported.load(Ordering::Relaxed), 200);
        assert!(parallel_map(&Vec::<u8>::new(), |value| *value, |_| {}).is_empty());
    }

    #[test]
    fn procedural_map_is_custom() {
        let surface = solid_map_surface_base64(960, 540).unwrap();
        let infantry = vec![vec![json!([0, 0]); 16]; 2];
        let tanks = vec![vec![json!([0, 0]); 4]; 2];
        let raw = json!({
            "map": {
                "map_surface": surface,
                "mode": "1v1",
                "infantry": infantry,
                "tanks": tanks,
                "cities": vec![json!([0, 0]); 8],
                "capitals": [0, 7],
                "bridges": []
            }
        });

        assert_eq!(replay_event_label(&raw).as_deref(), Some("Custom"));
        assert_eq!(replay_event_label(&json!({ "map": "35" })), None);
    }

    #[test]
    fn arbitrary_custom_map_is_labeled_custom() {
        let raw = json!({
            "map": {
                "map_surface": solid_map_surface_base64(960, 540).unwrap(),
                "mode": "1v1",
                "infantry": [[], []],
                "tanks": [[], []],
                "cities": [],
                "capitals": [0, 1],
                "bridges": []
            }
        });

        assert_eq!(replay_event_label(&raw).as_deref(), Some("Custom"));
    }

    #[test]
    fn nations_maps_are_named_by_their_cell_on_the_world_map() {
        let root = tempfile::tempdir().unwrap();
        let maps = InstalledMaps::read([root.path().to_path_buf()]);
        let write = |name: &str, mode: Option<&str>, surface: String| {
            let path = root.path().join(name);
            let mut raw = json!({
                "version": "1.5.1",
                "map": { "map_surface": surface, "mode": "1v1", "infantry": [[], []], "tanks": [[], []], "cities": [], "capitals": [0, 1], "bridges": [] }
            });
            if let Some(mode) = mode {
                raw["mode"] = json!(mode);
            }
            fs::write(&path, serde_json::to_vec(&raw).unwrap()).unwrap();
            let mut replay = parse_replay(&path).unwrap();
            refresh_replay_map_label(&mut replay, &maps);
            replay.summary
        };
        let piece = BASE64.encode(nations::world_piece_png(1392, 592));
        let nations = write("nations.rep", Some("world"), piece.clone());
        assert_eq!(nations.event_label.as_deref(), Some("Nations"));
        assert_eq!(nations.map_key.as_deref(), Some("nations:T16"));
        assert_eq!(nations.map_label.as_deref(), Some("Nations T16"));
        // Versions before 1.4 saved no mode: a map cut from the world is a Nations map.
        let older = write("older.rep", None, piece.clone());
        assert_eq!(older.event_label.as_deref(), Some("Nations"));
        assert_eq!(older.map_key.as_deref(), Some("nations:T16"));
        // The same picture in another mode is a custom map, as the game says.
        let custom = write("custom.rep", Some("1v1"), piece);
        assert_eq!(custom.event_label.as_deref(), Some("Custom"));
        assert!(custom.map_key.unwrap().starts_with("custom:"));
        // A Nations map that cannot be placed keeps its hash; an older one is custom.
        let unplaced = write("unplaced.rep", Some("world"), solid_map_surface_base64(960, 540).unwrap());
        assert_eq!(unplaced.event_label.as_deref(), Some("Nations"));
        assert!(unplaced.map_key.unwrap().starts_with("custom:"));
        // An older Nations map from a world that has since changed keeps its hash.
        let older_unplaced = write("older-unplaced.rep", None, solid_map_surface_base64(960, 540).unwrap());
        assert_eq!(older_unplaced.event_label.as_deref(), Some("Nations"));
        assert!(older_unplaced.map_key.unwrap().starts_with("custom:"));
        // A map drawn in the map editor carries a version, and is a custom map.
        let drawn = root.path().join("drawn.rep");
        fs::write(&drawn, serde_json::to_vec(&json!({
            "version": "1.3.7",
            "map": { "version": null, "map_surface": BASE64.encode(nations::world_piece_png(1392, 592)), "infantry": [[], []], "tanks": [[], []], "cities": [], "capitals": [0, 1], "bridges": [] }
        })).unwrap()).unwrap();
        let mut drawn = parse_replay(&drawn).unwrap();
        refresh_replay_map_label(&mut drawn, &maps);
        assert_eq!(drawn.summary.event_label.as_deref(), Some("Custom"));
        assert!(drawn.summary.map_key.unwrap().starts_with("custom:"));
    }

    #[test]
    fn cached_replay_map_label_refreshes_from_installed_maps() {
        let root = tempfile::tempdir().unwrap();
        let replay_path = root.path().join("match.rep");
        fs::write(&replay_path, serde_json::to_vec(&json!({
            "version": "1.4.1", "map": { "path": "assets/zolamare_maps/map55.png" }
        })).unwrap()).unwrap();
        let mut replay = parse_replay(&replay_path).unwrap();
        refresh_replay_map_label(&mut replay, &InstalledMaps::read([root.path().to_path_buf()]));
        assert_eq!(replay.summary.event_label.as_deref(), Some("Custom"));
        let cached = serde_json::to_vec(&replay).unwrap();
        let map_path = root.path().join("assets/zolamare_maps/map55.png");
        fs::create_dir_all(map_path.parent().unwrap()).unwrap();
        fs::write(map_path, b"official image").unwrap();
        let mut replay: ParsedReplay = serde_json::from_slice(&cached).unwrap();
        refresh_replay_map_label(&mut replay, &InstalledMaps::read([root.path().to_path_buf()]));
        assert_eq!(replay.summary.event_label, None);
    }

    #[test]
    fn new_vanilla_paths_are_not_custom() {
        let root = tempfile::tempdir().unwrap();
        for path in ["assets/fahero_maps/map50.png", "assets/eronion_maps/azure_rivers.png", "assets/zolamare_maps/map45.png"] {
            let path = root.path().join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"map image").unwrap();
        }
        let maps = InstalledMaps::read([root.path().to_path_buf()]);
        for path in ["assets/fahero_maps/map50.png", "assets/eronion_maps/azure_rivers.png", "assets\\zolamare_maps\\map45.png"] {
            let raw = json!({ "mode": "experiment", "map": { "path": path, "motorised": [[], []] } });
            assert_eq!(replay_map_id(&raw), Some(path.replace('\\', "/")));
            assert_eq!(maps.event_label(replay_map_id(&raw).as_deref(), None, true), None);
        }
        assert_eq!(replay_event_label(&json!({"map": {"path": "assets/custom_maps/my_map.png"}})).as_deref(), Some("Custom"));
        assert_eq!(replay_event_label(&json!({"map": "custom", "custom_map": {"map_surface": "custom-png"}})).as_deref(), Some("Custom"));
    }

    #[test]
    fn new_map_paths_resolve_pngs_without_allowing_traversal() {
        let root = env::temp_dir().join(format!("mod-map-path-test-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        let directory = root.join("assets/eronion_maps");
        fs::create_dir_all(&directory).unwrap();
        let png = directory.join("azure_rivers.png");
        fs::write(&png, b"test-image").unwrap();
        assert_eq!(map_image_path(&root, "assets/eronion_maps/azure_rivers.png"), Some(png.canonicalize().unwrap()));
        for path in ["assets/../../private.png", "C:/private.png", "assets/C:/private.png", "assets/eronion_maps/missing.png", "abc50"] {
            assert!(map_image_path(&root, path).is_none());
        }
        assert!(root.starts_with(env::temp_dir()));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn map_filename_validation_stays_inside_map_editor() {
        assert_eq!(
            safe_map_file_name("generated_map1.txt").unwrap(),
            "generated_map1.txt"
        );
        assert!(safe_map_file_name("../config.txt").is_err());
        assert!(safe_map_file_name(r"..\config.txt").is_err());
        assert!(safe_map_file_name("map.json").is_err());
    }

    #[test]
    fn default_map_surface_is_current_png_shape() {
        let data = default_game_map_value(4).unwrap();

        assert_eq!(map_team_count(&data), 4);
        assert_eq!(map_dimensions(&data), (960, 540));
        validate_game_map_value(&data).unwrap();
    }

    #[test]
    fn gzip_map_roundtrip_preserves_unknown_fields() {
        let root = env::temp_dir().join(format!(
            "more-of-dots-map-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        let path = root.join("map_test.txt");
        let mut data = default_game_map_value(2).unwrap();
        data.as_object_mut()
            .unwrap()
            .insert("version".to_string(), Value::Null);
        data.as_object_mut()
            .unwrap()
            .insert("custom_unknown".to_string(), json!({"kept": true}));

        write_gzip_json_file(&path, &data).unwrap();
        let read = read_gzip_json_file(&path).unwrap();

        assert_eq!(read.get("version"), Some(&Value::Null));
        assert_eq!(
            read.pointer("/custom_unknown/kept"),
            Some(&Value::Bool(true))
        );
        assert_eq!(map_dimensions(&read), (960, 540));

        let _ = fs::remove_file(&path);
        let _ = fs::remove_dir(&root);
    }

    #[test]
    fn replay_index_entry_invalidates_on_path_size_or_mtime_change() {
        let path = PathBuf::from(r"C:\replays\match.rep");
        let candidate = ReplayCandidate {
            path: path.clone(),
            original_path: path.clone(),
            file_name: "match.rep".to_string(),
            modified: 123,
            size: 456,
            known_hash: None,
            is_backup: false,
            thumbnail_replay_dir: None,
        };
        let parsed = ParsedReplay {
            summary: ReplaySummary {
                file_name: "match.rep".to_string(),
                file_path: path.to_string_lossy().to_string(),
                version: Some("1.2.18.3".to_string()),
                mode: None,
                team_size: 1,
                players: Vec::new(),
                draw: false,
                length: "0:00".to_string(),
                duration_seconds: 0,
                thumbnail_data_url: None,
                thumbnail_key: None,
                modified: 123,
                score_delta: None,
                event_label: None,
                map_key: None,
                map_label: None,
                hash: None,
            },
            result: None,
            map_id: None,
            custom_map_surface: None,
            custom_map: None,
            has_map: false,
        };
        let entry = ReplayIndexEntry {
            path_key: path_key(&path),
            original_path: path.to_string_lossy().to_string(),
            backup_path: path.to_string_lossy().to_string(),
            file_name: "match.rep".to_string(),
            modified: 123,
            size: 456,
            hash: "abc".to_string(),
            parsed: Some(parsed),
            reads_match_over: true,
        };

        assert!(replay_index_entry_matches(&entry, &candidate));

        let mut missing_version = entry.clone();
        missing_version.parsed.as_mut().unwrap().summary.version = None;
        assert!(!replay_index_entry_matches(&missing_version, &candidate));

        let mut changed = candidate.clone();
        changed.size += 1;
        assert!(!replay_index_entry_matches(&entry, &changed));

        let mut changed = candidate.clone();
        changed.modified += 1;
        assert!(!replay_index_entry_matches(&entry, &changed));

        let mut changed = candidate;
        changed.original_path = PathBuf::from(r"C:\replays\other.rep");
        assert!(!replay_index_entry_matches(&entry, &changed));
    }

    #[test]
    fn replay_index_invalidates_entries_from_an_older_schema() {
        let root = env::temp_dir().join(format!(
            "more-of-dots-replay-index-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        let path = root.join("replay-index.json");
        fs::write(
            &path,
            serde_json::to_vec(&json!({
                "version": REPLAY_INDEX_VERSION - 1,
                "entries": {
                    "stale": {"fileName": "stale.rep"},
                    "hashed": {"fileName": "hashed.rep", "hash": "abc", "size": 4, "parsed": {"old": "shape"}}
                }
            }))
            .unwrap(),
        )
        .unwrap();

        let store = load_replay_index(&path);

        assert_eq!(store.version, REPLAY_INDEX_VERSION);
        // Summaries are rebuilt, while file hashes are kept to spare re-hashing.
        assert_eq!(store.entries.len(), 1);
        let entry = &store.entries["hashed"];
        assert_eq!((entry.hash.as_str(), entry.size), ("abc", 4));
        assert!(entry.parsed.is_none());

        write_replay_index(&path, &store).unwrap();
        assert_eq!(load_replay_index(&path).entries.len(), 1);
        assert!(!path.with_extension("json.tmp").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn map_image_lookup_falls_back_to_zolamare_maps() {
        let root = env::temp_dir().join(format!(
            "more-of-dots-zolamare-map-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let map_dir = root.join("assets").join("zolamare_maps");
        fs::create_dir_all(&map_dir).unwrap();
        fs::write(map_dir.join("map33.png"), b"not-a-real-png-but-good-enough").unwrap();

        let data_url = map_image_data_url(&root, "33").unwrap();

        assert!(data_url.starts_with("data:image/png;base64,"));

        // With both sets installed, the number still names the Zolamare image.
        let fahero = root.join("assets").join("fahero_maps");
        fs::create_dir_all(&fahero).unwrap();
        fs::write(fahero.join("map33.png"), b"fahero").unwrap();
        assert_eq!(map_image_path(&root, "33"), Some(map_dir.join("map33.png")));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn replay_candidate_merge_prefers_live_file_for_same_hash() {
        let mut candidates = BTreeMap::new();
        let backup = ReplayCandidate {
            path: PathBuf::from(r"C:\runtime\replay-backups\abc.rep"),
            original_path: PathBuf::from(r"C:\runtime\replay-backups\abc.rep"),
            file_name: "abc.rep".to_string(),
            modified: 200,
            size: 10,
            known_hash: Some("abc".to_string()),
            is_backup: true,
            thumbnail_replay_dir: None,
        };
        let live = ReplayCandidate {
            path: PathBuf::from(r"C:\game\replays\replay.rep"),
            original_path: PathBuf::from(r"C:\game\replays\replay.rep"),
            file_name: "replay.rep".to_string(),
            modified: 100,
            size: 10,
            known_hash: Some("abc".to_string()),
            is_backup: false,
            thumbnail_replay_dir: Some(PathBuf::from(r"C:\game\replays")),
        };

        insert_candidate(&mut candidates, backup);
        insert_candidate(&mut candidates, live);

        assert_eq!(candidates.len(), 1);
        let candidate = candidates.values().next().unwrap();
        assert!(!candidate.is_backup);
        assert_eq!(candidate.file_name, "replay.rep");
        assert!(candidate.thumbnail_replay_dir.is_some());
    }

    #[test]
    fn replay_candidate_hash_dedupe_collapses_duplicate_files() {
        let root = env::temp_dir().join(format!(
            "more-of-dots-replay-dedupe-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        let first_path = root.join("first.rep");
        let second_path = root.join("second.rep");
        let unique_path = root.join("unique.rep");
        fs::write(&first_path, b"same replay bytes").unwrap();
        fs::write(&second_path, b"same replay bytes").unwrap();
        fs::write(&unique_path, b"different replay bytes").unwrap();

        let candidates = vec![
            ReplayCandidate {
                path: first_path.clone(),
                original_path: first_path,
                file_name: "first.rep".to_string(),
                modified: 100,
                size: 17,
                known_hash: None,
                is_backup: false,
                thumbnail_replay_dir: None,
            },
            ReplayCandidate {
                path: second_path.clone(),
                original_path: second_path,
                file_name: "second.rep".to_string(),
                modified: 200,
                size: 17,
                known_hash: None,
                is_backup: false,
                thumbnail_replay_dir: None,
            },
            ReplayCandidate {
                path: unique_path.clone(),
                original_path: unique_path,
                file_name: "unique.rep".to_string(),
                modified: 150,
                size: 22,
                known_hash: None,
                is_backup: false,
                thumbnail_replay_dir: None,
            },
        ];

        let (deduped, errors) = dedupe_replay_candidates_by_hash(candidates);

        assert!(errors.is_empty());
        assert_eq!(deduped.len(), 2);
        assert!(deduped
            .iter()
            .any(|candidate| candidate.file_name == "second.rep"));
        assert!(deduped
            .iter()
            .any(|candidate| candidate.file_name == "unique.rep"));

        let _ = fs::remove_dir_all(&root);
    }
}
