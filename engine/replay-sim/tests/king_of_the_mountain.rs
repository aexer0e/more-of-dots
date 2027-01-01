//! King of the Mountain (War of Dots 1.5.4): the setup the game makes from a classic
//! map, and how the match is scored. data/king_of_the_mountain.json holds the game's
//! own setup of each bundled map, read from the game itself.

use replay_sim::hill::{Score, NEUTRAL, SCORE_TARGET};
use replay_sim::replay::{Replay, UnitType};
use replay_sim::sim::Simulator;
use replay_sim::surface::MapFiles;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

fn read(root: &Value) -> Replay {
    let maps = Path::new(env!("CARGO_MANIFEST_DIR")).join("../maps").canonicalize().unwrap();
    Replay::from_json(root, &std::env::temp_dir(), &mut MapFiles { bundled: Some(maps), ..Default::default() }).unwrap()
}

/// A replay as the game saves it: an official map by its number alone.
fn game(map: &str, mode: &str) -> Value {
    json!({ "version": "1.5.4", "mode": mode, "map": map, "0": { "type": "match_over", "content": { "result": 1 } } })
}

#[test]
fn every_bundled_map_is_set_up_as_the_game_does_it() {
    let expected: Value = serde_json::from_str(include_str!("data/king_of_the_mountain.json")).unwrap();
    for (map, expected) in expected.as_object().unwrap() {
        let replay = read(&game(map, "king_of_the_mountain"));
        let hill = replay.map.cities.last().unwrap();
        assert_eq!(json!([hill.x as i64, hill.y as i64]), expected["hill"], "Hill of map {map}");
        assert_eq!(json!(replay.map.cities.len()), expected["cities"], "Cities of map {map}");
        let units: Vec<String> = replay
            .units
            .iter()
            .map(|u| format!("{} {} {} {}", u.owner, if u.kind == UnitType::Infantry { "infantry" } else { "tank" }, u.position.x, u.position.y))
            .collect();
        assert_eq!(json!(units.len()), expected["units"], "Units of map {map}");
        assert_eq!(json!(format!("{:x}", Sha256::digest(units.join("\n")))), expected["sha256"], "Units of map {map}");
        let sim = Simulator::new(replay);
        let colors: Vec<i64> = sim.territory.city_colors.iter().map(|&color| if color == NEUTRAL { -1 } else { color as i64 }).collect();
        assert_eq!(json!(colors), expected["colors"], "City owners of map {map}");
        assert_eq!(json!(sim.economy.capitals), expected["capitals"], "Capitals of map {map}");
    }
}

#[test]
fn other_modes_keep_the_classic_layout_of_the_same_map() {
    let classic = read(&game("1", "classic"));
    let hill = read(&game("1", "king_of_the_mountain"));
    assert!(classic.map.objectives.cities.is_empty());
    assert_eq!(classic.map.cities.len(), 12);
    assert!(hill.units.len() < classic.units.len());
    assert_eq!(hill.map.objectives.cities, [hill.map.cities.len() - 1]);
}

#[test]
fn the_first_side_to_hold_the_hill_for_seven_minutes_wins() {
    let mut score = Score::new(vec![1], Some(SCORE_TARGET), &[0, NEUTRAL], 2);
    let mut play = |holder: usize, frames: u32| {
        for _ in 0..frames {
            score.advance(&[0, holder]);
        }
        (score.points(), score.winner)
    };
    // Nobody scores while no side holds it, and a lost hill keeps its points.
    assert_eq!(play(NEUTRAL, 100), (vec![0, 0], None));
    assert_eq!(play(1, 12_599), (vec![0, 12_599], None));
    assert_eq!(play(0, 500), (vec![500, 12_599], None));
    assert_eq!(play(1, 1), (vec![500, 12_600], Some(1)));
    assert_eq!(play(0, 13_000).1, Some(1));
}

#[test]
fn a_recorded_setup_is_played_as_it_is() {
    // A map saved after the game set it up names its hill and is not thinned again.
    let mut root = game("1", "king_of_the_mountain");
    root["map"] = json!({
        "path": "map1.png",
        "infantry": [[[100, 450], [120, 500]], [[1500, 450], [1480, 500]]],
        "cities": [[200, 450], [1400, 450], [300, 450]], "capitals": [0, 1],
        "objectives": [2], "neutral_cities": [2], "score_target": 900, "city_victory": false
    });
    root["10"] = json!({ "type": "update", "content": { "orders": [{ "index": 0, "path": [[100, 450], [300, 450]] }] } });
    let replay = read(&root);
    assert_eq!((replay.units.len(), replay.map.cities.len()), (4, 3));
    assert_eq!(replay.map.objectives.target, Some(900));
    let mut sim = Simulator::new(replay);
    assert_eq!(sim.territory.city_colors, [0, 1, NEUTRAL]);
    // Blue's first unit walks onto the hill, holds it for 900 frames and wins with one of
    // the two capitals still red.
    let mut frame = 0;
    while sim.economy.winner.is_none() && frame < 3000 {
        sim.live_tick(frame);
        frame += 1;
    }
    assert_eq!(sim.economy.winner, Some(0));
    assert_eq!(sim.territory.score.points(), [900, 0]);
}
