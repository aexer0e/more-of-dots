//! Supply groups since War of Dots 1.5.1.2: each side's pieces of grid cells, and
//! which replays find them that way.

use flate2::{Compression, GzBuilder};
use replay_sim::geom::Vec2;
use replay_sim::replay::{parse_replay_bytes, Replay, CELL_GROUPS_SINCE};
use replay_sim::sim::Simulator;
use replay_sim::surface::MapFiles;
use replay_sim::territory::Territory;
use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;

fn replay(root: &Value) -> Replay {
    let maps = Path::new(env!("CARGO_MANIFEST_DIR")).join("../maps").canonicalize().unwrap();
    Replay::from_json(root, &std::env::temp_dir(), &mut MapFiles { bundled: Some(maps), ..Default::default() }).unwrap()
}

fn root(version: &str) -> Value {
    json!({
        "version": version, "end": 0,
        "map": {
            "path": "map1.png",
            "infantry": [[[100, 450]], [[1500, 450]]],
            "cities": [[200, 450], [1400, 450]], "capitals": [0, 1]
        }
    })
}

#[test]
fn groups_are_pieces_of_cells() {
    // 12 by 10 cells of side 0, with a 3 by 3 pocket of side 1 holding an island of
    // side 0 in its middle, and a lone cell of side 1 touching the pocket's corner.
    let (width, height) = (12, 10);
    let mut regions = vec![0u8; width * height];
    for x in 4..=6 {
        for y in 4..=6 {
            regions[x * height + y] = 1;
        }
    }
    regions[5 * height + 5] = 0;
    regions[7 * height + 7] = 1;
    let mut territory = Territory::with_city_colors(width * 10, height * 10, 2, vec![0, 0, 1]);
    territory.regions = Some(regions);
    territory.cell_groups = true;
    territory.influence_units = vec![true, true, true, true, true, true, false];
    let units = [
        (0, 0, Vec2::new(15.0, 15.0)), // side 0's main piece
        (1, 0, Vec2::new(55.0, 55.0)), // the island
        (2, 0, Vec2::new(45.0, 45.0)), // on the pocket: in no group
        (3, 1, Vec2::new(45.0, 55.0)), // the pocket
        (4, 1, Vec2::new(75.0, 75.0)), // the lone cell, not joined by its corner
        (5, 1, Vec2::new(15.0, 85.0)), // on side 0's cells: in no group
        (6, 0, Vec2::new(25.0, 25.0)), // not influencing
    ];
    let cities = [
        Vec2::new(39.9, 39.9), // side 0, at the corner of a cell beside the pocket
        Vec2::new(65.0, 45.0), // side 0, on the pocket: in no group
        Vec2::new(75.0, 75.0), // side 1, on the lone cell
    ];
    let (dots, city_groups) = territory.grid_groups_of(&units, &cities);
    // The pocket is no group of side 0's, and what lies in it is in none; the island
    // is a group of its own. Pieces come in the order of their first cell, x-major.
    assert_eq!(dots[0], vec![vec![0], vec![1]]);
    assert_eq!(city_groups[0], vec![vec![0], vec![]]);
    assert_eq!(dots[1], vec![vec![3], vec![4]]);
    assert_eq!(city_groups[1], vec![vec![], vec![2]]);
}

#[test]
fn replays_written_since_1_5_1_2_find_groups_from_cells() {
    let at = |time: Option<u64>, version: &str| {
        let mut root = root(version);
        if let Some(time) = time {
            root["recorded"] = json!(time);
        }
        replay(&root).cell_groups()
    };
    assert!(!at(None, "1.5.1"));
    assert!(!at(Some(CELL_GROUPS_SINCE - 1), "1.5.1"));
    assert!(at(Some(CELL_GROUPS_SINCE), "1.5.1"));
    assert!(at(None, "1.5.1.2"));
    assert!(at(None, "1.5.2"));
    assert!(!at(None, "1.4.1"));
    assert!(!at(Some(CELL_GROUPS_SINCE), "1.5.1.1"));
    assert!(at(Some(CELL_GROUPS_SINCE), "1.4.1")); // More of Dots wrote this explicitly.
}

#[test]
fn the_gzip_header_gives_the_time_a_replay_was_written() {
    let gzip = |time: u32, root: &Value| {
        let mut encoder = GzBuilder::new().mtime(time).write(Vec::new(), Compression::fast());
        encoder.write_all(root.to_string().as_bytes()).unwrap();
        encoder.finish().unwrap()
    };
    let new = parse_replay_bytes(&gzip(CELL_GROUPS_SINCE as u32 + 60, &root("1.5.1"))).unwrap();
    assert_eq!(new["recorded"], json!(CELL_GROUPS_SINCE + 60));
    assert!(Simulator::new(replay(&new)).territory.cell_groups);
    let old = parse_replay_bytes(&gzip(CELL_GROUPS_SINCE as u32 - 60, &root("1.5.1"))).unwrap();
    assert!(!Simulator::new(replay(&old)).territory.cell_groups);
    // A time the replay names itself (a match continued from a replay keeps the
    // original's) stands over the header's.
    let mut kept = root("1.5.1");
    kept["recorded"] = json!(CELL_GROUPS_SINCE + 5);
    assert_eq!(parse_replay_bytes(&gzip(1, &kept)).unwrap()["recorded"], json!(CELL_GROUPS_SINCE + 5));
    kept["recorded"] = Value::Null;
    assert!(replay(&parse_replay_bytes(&gzip(CELL_GROUPS_SINCE as u32, &kept)).unwrap()).cell_groups());
    // A new gzip wrapper alone cannot upgrade an older game's rules.
    let repacked = parse_replay_bytes(&gzip(CELL_GROUPS_SINCE as u32, &root("1.4.1"))).unwrap();
    assert!(!replay(&repacked).cell_groups());
    // Plain JSON and a header without a time give none.
    assert!(parse_replay_bytes(root("1.5.1").to_string().as_bytes()).unwrap().get("recorded").is_none());
    assert!(parse_replay_bytes(&gzip(0, &root("1.5.1"))).unwrap().get("recorded").is_none());
}
