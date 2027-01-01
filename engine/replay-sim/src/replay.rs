//! Reading .rep files: version and mode rules, the map and the recorded commands.

use crate::deployments;
use crate::geom::Vec2;
use crate::hill::{self, Objectives};
use crate::surface::{MapFiles, MapSurface};
use flate2::read::GzDecoder;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::path::Path;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UnitType {
    Infantry,
    Tank,
    Motorised,
}

impl UnitType {
    pub fn name(self) -> &'static str {
        match self {
            UnitType::Infantry => "infantry",
            UnitType::Tank => "tank",
            UnitType::Motorised => "motorised",
        }
    }

    /// The row in the speed, damage and matchup tables, and the binary frame code.
    pub fn index(self) -> usize {
        self as usize
    }

    fn parse(name: &str) -> Option<UnitType> {
        match name {
            "infantry" => Some(UnitType::Infantry),
            "tank" => Some(UnitType::Tank),
            "motorised" => Some(UnitType::Motorised),
            _ => None,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Unit {
    pub id: usize,
    pub owner: usize,
    pub kind: UnitType,
    pub position: Vec2,
    pub health: f64,
    pub max_health: f64,
    pub morale: f64,
    pub in_city: bool,
    pub damage_received: f64,
    pub retreating: bool,
    pub retreated: bool,
    pub healing: bool,
    pub terrain: &'static str,
    pub stuck_timer: i32,
    pub objective_frame: i32,
    pub path: Vec<Vec2>,
    pub path_index: usize,
    pub fighting: bool,
    pub speed: f64,
    pub ship: bool,
    pub ship_land_blocked: bool,
    pub active: bool,
    pub water_timer: i32,
    pub ship_timer: i32,
    pub target_id: i32,
    pub destroyed: bool,
    pub had_objective: bool,
    pub previous_position: Vec2,
    pub simulation_position: Vec2,
    pub contact_position: Vec2,
    pub facing: Vec2,
    pub visual_direction: Vec2,
    pub first_visual_direction: Vec2,
    pub first_vibration: f64,
    pub second_vibration: f64,
}

impl Unit {
    pub fn new(id: usize, owner: usize, kind: UnitType, position: Vec2, max_health: f64) -> Unit {
        Unit {
            id,
            owner,
            kind,
            position,
            health: max_health,
            max_health,
            morale: 100.0,
            in_city: false,
            damage_received: 0.0,
            retreating: false,
            retreated: false,
            healing: false,
            terrain: "plain",
            stuck_timer: 0,
            objective_frame: 0,
            path: Vec::new(),
            path_index: 0,
            fighting: false,
            speed: 0.0,
            ship: false,
            ship_land_blocked: false,
            active: true,
            water_timer: 0,
            ship_timer: 0,
            target_id: -1,
            destroyed: false,
            had_objective: false,
            previous_position: position,
            simulation_position: position,
            contact_position: Vec2::default(),
            facing: Vec2::new(1.0, 0.0),
            visual_direction: Vec2::new(1.0, 0.0),
            first_visual_direction: Vec2::new(1.0, 0.0),
            first_vibration: 0.0,
            second_vibration: 0.0,
        }
    }

    pub fn alive(&self) -> bool {
        self.active && self.health > 0.0
    }

    pub fn remaining_path(&self) -> &[Vec2] {
        &self.path[self.path_index.min(self.path.len())..]
    }
}

#[derive(Clone, Debug)]
pub struct Order {
    pub unit_id: i32,
    pub points: Vec<Vec2>,
}

/// A production command either sets a side's rate and unit type, or (with zone)
/// chooses which of its cities produce.
#[derive(Clone, Debug)]
pub struct Production {
    pub slot: usize,
    pub kind: UnitType,
    pub rate: f64,
    pub zone: Option<Vec<i32>>,
    pub ratio: Option<f64>,
}

pub struct ReplayMap {
    pub width: usize,
    pub height: usize,
    /// The recorded map image, base64.
    pub map_surface: Option<String>,
    pub surface: MapSurface,
    pub infantry: Vec<Vec<Vec2>>,
    pub tanks: Vec<Vec<Vec2>>,
    pub motorised: Vec<Vec<Vec2>>,
    pub cities: Vec<Vec2>,
    pub capitals: Vec<i32>,
    /// What the match is decided by besides its cities (King of the Mountain).
    pub objectives: Objectives,
}

pub struct Replay {
    pub mode: String,
    pub version: String,
    pub source_mode: String,
    pub legacy_production: bool,
    pub end_tick: i32,
    /// The recording player's result (1 win, 0 loss, 0.5 peace, -1 ...); it picks the end sound.
    pub result: Option<f64>,
    pub map: ReplayMap,
    pub player_names: Vec<String>,
    pub player_labels: Vec<Vec<String>>,
    pub units: Vec<Unit>,
    pub orders: HashMap<i32, Vec<Order>>,
    pub productions: HashMap<i32, Vec<Production>>,
    /// When the game wrote the replay, in Unix seconds: the replay's `recorded`
    /// field, which `parse_replay_bytes` fills from the gzip header the game writes.
    pub recorded: Option<u64>,
}

/// War of Dots 1.5.1.2 (released on Steam at 2026-12-14 11:26:01 UTC) still writes
/// "1.5.1" into its replays, but finds supply groups from grid cells
/// (`Replay::cell_groups`). Replays written from then on follow it.
pub const CELL_GROUPS_SINCE: u64 = 1_797_247_561;

/// The most colors a match has: free-for-alls take up to ten players since 1.5.1.
pub const MAX_SIDES: usize = 10;

/// The game's side colors, in side order.
pub const SIDE_COLORS: [&str; MAX_SIDES] = ["blue", "red", "purple", "orange", "green", "cyan", "pink", "yellow", "brown", "magenta"];

/// The game's text and line color for each side, from its colour table.
pub const SIDE_RGB: [[i32; 3]; MAX_SIDES] = [
    [0, 0, 255],
    [255, 0, 0],
    [156, 0, 187],
    [255, 140, 57],
    [85, 206, 88],
    [72, 228, 206],
    [244, 174, 201],
    [178, 178, 0],
    [185, 122, 87],
    [175, 0, 114],
];

/// The game's world size for a map image: 960-wide images play at 1600x900, the
/// 3840-wide maps of large free-for-alls at 3840x2160, everything else at 1920x1080.
pub fn world_size(image_width: usize) -> (usize, usize) {
    match image_width {
        960 => (1600, 900),
        3840 => (3840, 2160),
        _ => (1920, 1080),
    }
}

/// System.Version: two to four components; a missing one compares as -1.
fn parse_version(text: &str) -> Option<[i32; 4]> {
    let parts: Vec<&str> = text.split('.').collect();
    if !(2..=4).contains(&parts.len()) {
        return None;
    }
    let mut version = [-1; 4];
    for (i, part) in parts.iter().enumerate() {
        let part = part.trim();
        let digits = part.strip_prefix('+').unwrap_or(part);
        if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        version[i] = digits.parse().ok()?;
    }
    Some(version)
}

fn version_below(version: &str, limit: [i32; 4]) -> Option<bool> {
    parse_version(version).map(|v| v < limit)
}

/// Whether replays of this game version record each frame as an event (`event_content`).
pub fn records_events(version: &str) -> bool {
    version_below(version, [1, 5, 3, -1]) == Some(false)
}

impl Replay {
    pub fn conditional_retreat_rolls(&self) -> bool {
        version_below(&self.version, [1, 3, -1, -1]) == Some(true)
    }

    pub fn rounded_retreat_comparison(&self) -> bool {
        version_below(&self.version, [1, 3, -1, -1]) != Some(true)
    }

    /// The Rust core introduced in 1.5.1 blocks a move when mountain
    /// contacts have no net direction. Older cores used the NumPy sum as-is.
    pub fn blocks_balanced_mountains(&self) -> bool {
        version_below(&self.version, [1, 5, 1, -1]) == Some(false)
    }

    pub fn full_precision_positions(&self) -> bool {
        version_below(&self.version, [1, 2, 23, -1]) == Some(true)
    }

    /// Whether supply groups are the side's pieces of grid cells, as since 1.5.1.2,
    /// rather than its outlines (`Territory::cell_groups`).
    pub fn cell_groups(&self) -> bool {
        match parse_version(&self.version) {
            // The game kept writing 1.5.1. More of Dots also saved new matches
            // as 1.4.1 with an explicit recording time.
            Some([1, 5, 1, -1] | [1, 4, 1, -1]) => self.recorded.is_some_and(|time| time >= CELL_GROUPS_SINCE),
            Some(version) => version >= [1, 5, 1, 2],
            None => false,
        }
    }

    pub fn roll_production_before_block(&self) -> bool {
        self.legacy_production && version_below(&self.version, [1, 3, -1, -1]) == Some(false)
    }

    pub fn approximate_rules(&self) -> bool {
        !matches!(self.version.as_str(), "1.4.1" | "1.5.1" | "1.5.2" | "1.5.3" | "1.5.4")
            || self.legacy_production
            || !matches!(self.source_mode.as_str(), "classic" | "blitz" | "experiment" | "avalanche" | "1v1" | "2v2" | "v3" | "v4" | "ffa" | "king_of_the_mountain")
    }

    pub fn simulation_profile(&self) -> &'static str {
        if self.cell_groups() {
            "wod-1.5.1.2-cell-groups"
        } else if self.legacy_production {
            "wod-legacy-mixed-v1"
        } else {
            "wod-1.4.1-ea9225cf"
        }
    }

    pub fn experimental(&self) -> bool {
        self.mode == "experiment"
    }

    /// Avalanche plays by the classic rules; the game only changes its starting funds.
    pub fn avalanche(&self) -> bool {
        self.mode == "avalanche"
    }

    pub fn side_count(&self) -> usize {
        self.map.infantry.len()
    }

    pub fn colors(&self) -> &'static [&'static str] {
        &SIDE_COLORS[..self.side_count().min(SIDE_COLORS.len())]
    }

    pub fn order_count(&self) -> usize {
        self.orders.values().map(Vec::len).sum()
    }

    pub fn production_count(&self) -> usize {
        self.productions.values().map(Vec::len).sum()
    }

    pub fn read(path: &Path, files: &mut MapFiles) -> Result<Replay, String> {
        let root = read_json_file(path)?;
        let full = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
        let directory = full.parent().map(Path::to_path_buf).unwrap_or_default();
        Replay::from_json(&root, &directory, files)
    }

    pub fn from_json(root: &Value, replay_dir: &Path, files: &mut MapFiles) -> Result<Replay, String> {
        if !root.is_object() {
            return Err("The replay is not a JSON object.".into());
        }
        // Saved replays also use mode for the match format. 2v2 (two players per
        // color) and free-for-all use the classic rules.
        let mut map_value = root.get("map").cloned().unwrap_or(Value::Null);
        let mut have_map = map_value.is_object();
        if !have_map {
            if let Some(custom) = root.get("custom_map").filter(|m| m.is_object()) {
                map_value = custom.clone();
                have_map = true;
            }
        }
        if !have_map {
            if let Some(built_in) = deployments::try_resolve(&map_value, text(root, "mode"), &files.replay_dirs) {
                map_value = built_in;
                have_map = true;
            }
        }
        if !have_map {
            // A PNG can exist even when its mode-specific deployment is unknown.
            let id = match &map_value {
                Value::String(text) => text.clone(),
                Value::Number(number) => number.to_string(),
                _ => String::new(),
            };
            return Err(if text(root, "mode") == Some("blitz") {
                "This Blitz replay is missing its starting units. Open the original .rep with the Blitz layout.".into()
            } else if !id.is_empty() {
                format!("This replay records map number ({id}), but the player has no layout of starting units and cities for this map and mode yet. Any replay of this map that records its full layout, such as one from experiment mode, provides it once it is among your replays.")
            } else {
                "This replay does not record its map, so it cannot be played back.".into()
            });
        }
        let version_name = text(root, "version").unwrap_or("unknown").to_string();
        let pygame_ce_raster = version_below(&version_name, [1, 3, 7, -1]) != Some(true);
        let match_mode = text(root, "mode").or_else(|| text(&map_value, "mode")).unwrap_or("classic").to_string();
        let hill = deployments::normalize_mode(Some(&match_mode)) == "king_of_the_mountain";
        let map = ReplayMap::read(&map_value, replay_dir, pygame_ce_raster, hill, files)?;
        let mut mode_name = deployments::rules_mode(Some(&match_mode)).to_string();
        // Files with new/unknown version strings still get a playback attempt. The
        // command schema determines production behavior, not an allowlist of versions.
        let (mut legacy_production, mut modern_production) = (false, false);
        let events = event_frames(root);
        let object = events.as_ref().unwrap_or_else(|| root.as_object().unwrap());
        for (name, frame) in object {
            if parse_int(name).is_none() || !frame.is_object() {
                continue;
            }
            for (key, entry) in frame.as_object().unwrap() {
                if !key.starts_with("production") || !entry.is_object() {
                    continue;
                }
                legacy_production |= entry.get("ratio").is_some() || entry.get("rate").is_some();
                modern_production |= entry.get("production_type").is_some();
                if text(entry, "production_type") == Some("motorised") {
                    mode_name = "experiment".into();
                }
            }
        }
        if map.motorised.iter().any(|side| !side.is_empty()) {
            mode_name = "experiment".into();
        }
        if !legacy_production && !modern_production {
            if let Some(below) = version_below(&version_name, [1, 4, -1, -1]) {
                legacy_production = below;
            }
        }
        let mut units = Vec::new();
        let experimental = mode_name == "experiment";
        for side in 0..map.infantry.len() {
            for p in &map.infantry[side] {
                units.push(Unit::new(units.len(), side, UnitType::Infantry, *p, 100.0));
            }
            for p in &map.tanks[side] {
                units.push(Unit::new(units.len(), side, UnitType::Tank, *p, 200.0));
            }
            if experimental {
                for p in &map.motorised[side] {
                    units.push(Unit::new(units.len(), side, UnitType::Motorised, *p, 100.0));
                }
            }
        }
        if units.is_empty() {
            return Err("The initial deployment contains no units.".into());
        }
        let mut orders: HashMap<i32, Vec<Order>> = HashMap::new();
        let mut productions: HashMap<i32, Vec<Production>> = HashMap::new();
        for (name, value) in object {
            let Some(tick) = parse_int(name) else { continue };
            if tick < 0 || !value.is_object() {
                continue;
            }
            for (key, entry) in value.as_object().unwrap() {
                if key.starts_with("production") {
                    if !entry.is_object() {
                        continue;
                    }
                    let slot = match entry.get("color") {
                        Some(color) => int32(color)?,
                        None => 0,
                    };
                    if slot < 0 || slot as usize >= map.infantry.len() {
                        continue;
                    }
                    if let Some(zone_value) = entry.get("zone") {
                        let mut zone = Vec::new();
                        for city in array(zone_value)? {
                            let city = int32(city)?;
                            if city >= 0 && (city as usize) < map.cities.len() && !zone.contains(&city) {
                                zone.push(city);
                            }
                        }
                        productions.entry(tick).or_default().push(Production { slot: slot as usize, kind: UnitType::Infantry, rate: 0.0, zone: Some(zone), ratio: None });
                        continue;
                    }
                    let rate = number(entry, "production_rate").or_else(|| number(entry, "rate")).unwrap_or(0.7);
                    let kind = text(entry, "production_type").and_then(UnitType::parse).unwrap_or(UnitType::Infantry);
                    let ratio = number(entry, "ratio").map(|r| r.clamp(0.0, 1.0));
                    productions.entry(tick).or_default().push(Production { slot: slot as usize, kind, rate: rate.max(0.0), zone: None, ratio });
                    continue;
                }
                let Some(id) = parse_int(key) else { continue };
                let mut points = Vec::new();
                for point in array(entry)? {
                    let values = array(point)?;
                    if values.len() < 2 {
                        return Err("Replay point must contain x and y.".into());
                    }
                    points.push(Vec2::new(double(&values[0])?, double(&values[1])?));
                }
                orders.entry(tick).or_default().push(Order { unit_id: id, points });
            }
        }
        let finish = match_over(root);
        let end_tick = match (root.get("end"), &finish) {
            (Some(end), _) => int32(end)?,
            (None, Some((frame, _))) => *frame,
            // A recording that stops before its match ends still plays to its last event.
            (None, None) if events.is_some() => frames_of(root).map(|(frame, _)| frame).max().unwrap_or(0),
            (None, None) => orders.keys().chain(productions.keys()).copied().max().unwrap_or(0),
        };
        if end_tick < 0 {
            return Err("Replay end frame must be non-negative.".into());
        }
        let result = match root.get("result").or(finish.as_ref().map(|(_, result)| result)) {
            Some(Value::Number(n)) => n.as_f64(),
            Some(Value::Bool(true)) => Some(1.0),
            Some(Value::Bool(false)) => Some(0.0),
            _ => None,
        };
        Ok(Replay {
            version: version_name,
            source_mode: match_mode,
            legacy_production,
            mode: mode_name,
            end_tick,
            result,
            map,
            player_names: read_player_names(root),
            player_labels: read_player_labels(root),
            units,
            orders,
            productions,
            recorded: root.get("recorded").and_then(Value::as_f64).filter(|time| time.is_finite() && *time > 0.0).map(|time| time as u64),
        })
    }
}

impl ReplayMap {
    /// With `hill`, the map is set up for King of the Mountain unless it already is.
    fn read(map: &Value, replay_dir: &Path, pygame_ce_raster: bool, hill: bool, files: &mut MapFiles) -> Result<ReplayMap, String> {
        fn sides(map: &Value, name: &str, side_count: usize) -> Result<Vec<Vec<Vec2>>, String> {
            let Some(value) = map.get(name) else { return Ok(vec![Vec::new(); side_count]) };
            array(value)?.iter().map(|side| array(side)?.iter().map(point).collect()).collect()
        }
        let mut cities = match map.get("cities") {
            Some(value) => array(value)?.iter().map(point).collect::<Result<Vec<_>, _>>()?,
            None => Vec::new(),
        };
        let mut infantry = sides(map, "infantry", 2)?;
        if !(2..=MAX_SIDES).contains(&infantry.len()) {
            return Err(format!("The simulation profile supports two to {MAX_SIDES} colors."));
        }
        let mut tanks = sides(map, "tanks", infantry.len())?;
        let mut motorised = sides(map, "motorised", infantry.len())?;
        if tanks.len() != infantry.len() || motorised.len() != infantry.len() {
            return Err("Deployment arrays must have the same number of colors.".into());
        }
        let map_path = match map.get("path") {
            None | Some(Value::Null) => None,
            Some(Value::String(path)) => Some(path.clone()),
            Some(_) => return Err("The map path must be text.".into()),
        };
        let embedded = map.get("map_surface");
        let (surface, source_surface) = match embedded {
            Some(value) => {
                let encoded = value.as_str();
                (encoded.and_then(MapSurface::decode_base64), encoded.map(str::to_string))
            }
            None => match files.resolve(map_path.as_deref(), replay_dir) {
                Some(bytes) => (MapSurface::decode(&bytes), Some(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes))),
                None => (None, None),
            },
        };
        let surface = surface.ok_or_else(|| format!("Cannot decode terrain map '{}'.", map_path.as_deref().unwrap_or("")))?;
        let bridges = match map.get("bridges") {
            Some(value) => array(value)?.iter().map(|bridge| array(bridge)?.iter().map(point).collect()).collect::<Result<Vec<Vec<Vec2>>, String>>()?,
            None => Vec::new(),
        };
        let (width, height) = world_size(surface.width);
        let mut capitals = match map.get("capitals") {
            Some(value) => array(value)?.iter().map(int32).collect::<Result<Vec<_>, _>>()?,
            None => Vec::new(),
        };
        // The game adds these to a map as it sets it up, and a recorded map keeps them.
        let indices = |name: &str| -> Result<Vec<usize>, String> {
            let Some(value) = map.get(name).filter(|value| !value.is_null()) else { return Ok(Vec::new()) };
            array(value)?.iter().map(|index| index.as_u64().map(|index| index as usize).filter(|&index| index < cities.len()).ok_or_else(|| format!("The map's {name} must be numbers of its cities."))).collect()
        };
        let mut objectives = Objectives {
            cities: indices("objectives")?,
            neutral: indices("neutral_cities")?,
            target: number(map, "score_target").map(|target| target.max(0.0) as u32),
            no_city_victory: map.get("city_victory") == Some(&Value::Bool(false)),
        };
        if hill && objectives.cities.is_empty() {
            let mut layout = hill::Layout { infantry: &mut infantry, tanks: &mut tanks, motorised: &mut motorised, cities: &mut cities, capitals: &mut capitals };
            objectives = hill::prepare(&mut layout, &surface, width, height);
        }
        let clearings: Vec<Vec2> = if hill { objectives.cities.iter().map(|&city| cities[city]).collect() } else { Vec::new() };
        let surface = surface.rasterize_cleared(&cities, &bridges, width, height, pygame_ce_raster, &clearings)?;
        Ok(ReplayMap { width, height, map_surface: source_surface.filter(|s| !s.trim().is_empty()), surface, infantry, tanks, motorised, cities, capitals, objectives })
    }
}

fn read_player_labels(root: &Value) -> Vec<Vec<String>> {
    let Some(Value::Array(players)) = root.get("player_usernames") else { return Vec::new() };
    fn label(player: &Value) -> String {
        if let Value::String(name) = player {
            return name.clone();
        }
        let name = text(player, "username").unwrap_or("");
        let title = text(player, "title").unwrap_or("");
        if title.is_empty() {
            name.to_string()
        } else {
            format!("{name} [{title}]")
        }
    }
    players
        .iter()
        .map(|side| match side {
            Value::Array(team) => team.iter().map(label).collect(),
            other => vec![label(other)],
        })
        .collect()
}

fn read_player_names(root: &Value) -> Vec<String> {
    let default = || vec!["blue".to_string(), "red".to_string()];
    let Some(Value::Array(sides)) = root.get("player_usernames") else { return default() };
    let mut names: Vec<String> = Vec::new();
    for side in sides {
        // A 2v2 side names both teammates.
        let name = match side {
            Value::Array(team) => Some(
                team.iter()
                    .filter_map(|x| match x {
                        Value::String(s) => Some(s.as_str()),
                        other => text(other, "username"),
                    })
                    .filter(|x| !x.trim().is_empty())
                    .collect::<Vec<_>>()
                    .join(" & "),
            ),
            Value::String(name) => Some(name.clone()),
            other => text(other, "username").map(str::to_string),
        };
        match name {
            Some(name) if !name.trim().is_empty() => names.push(name),
            _ => names.push(format!("player{}", names.len() + 1)),
        }
    }
    if names.is_empty() {
        default()
    } else {
        names
    }
}

/// The replay's frame entries, by frame number, in the order they are stored.
fn frames_of(root: &Value) -> impl Iterator<Item = (i32, &Value)> {
    root.as_object().into_iter().flatten().filter_map(|(name, entry)| Some((parse_int(name).filter(|&frame| frame >= 0)?, entry)))
}

/// What a frame records since 1.5.3: `{"type": "update" | "match_over", "content": {...}}`.
/// Earlier versions store the commands themselves, by unit number.
fn event_content(entry: &Value) -> Option<&Map<String, Value>> {
    text(entry, "type")?;
    entry.get("content")?.as_object()
}

/// The frame a match ended on and its result, which replays record as an event since
/// 1.5.3. Earlier versions have `end` and `result` fields instead.
pub fn match_over(root: &Value) -> Option<(i32, Value)> {
    frames_of(root)
        .filter(|(_, entry)| text(entry, "type") == Some("match_over"))
        .filter_map(|(frame, entry)| Some((frame, event_content(entry)?.get("result").cloned().unwrap_or(Value::Null))))
        .max_by_key(|(frame, _)| *frame)
}

/// The commands of a replay written since 1.5.3, as earlier versions store them, or
/// None for an earlier replay. A production command there names only what it changes;
/// the side's other setting stays as it was.
fn event_frames(root: &Value) -> Option<Map<String, Value>> {
    let mut events: Vec<_> = frames_of(root).filter_map(|(frame, entry)| Some((frame, event_content(entry)?))).collect();
    if events.is_empty() {
        return None;
    }
    events.sort_by_key(|(frame, _)| *frame);
    fn list<'a>(content: &'a Map<String, Value>, name: &str) -> &'a [Value] {
        content.get(name).and_then(Value::as_array).map_or(&[], Vec::as_slice)
    }
    let mut settings: BTreeMap<i64, (Value, Value)> = BTreeMap::new();
    let mut frames = Map::new();
    for (frame, content) in events {
        let mut commands = Map::new();
        for order in list(content, "orders") {
            // A unit ordered twice in a frame follows the later order.
            if let (Some(unit), Some(path)) = (order.get("index").and_then(Value::as_i64), order.get("path")) {
                commands.insert(unit.to_string(), path.clone());
            }
        }
        for (i, command) in list(content, "production").iter().enumerate() {
            let color = command.get("color").and_then(Value::as_i64).unwrap_or(0);
            if let Some(zone) = command.get("production_zone") {
                commands.insert(format!("production{i:04}zone"), json!({ "color": color, "zone": zone }));
            }
            let (rate, kind) = (command.get("production_rate"), command.get("production_type"));
            if rate.is_none() && kind.is_none() {
                continue;
            }
            let setting = settings.entry(color).or_insert_with(|| (json!(0.7), json!("infantry")));
            if let Some(rate) = rate {
                setting.0 = rate.clone();
            }
            if let Some(kind) = kind {
                setting.1 = kind.clone();
            }
            commands.insert(format!("production{i:04}"), json!({ "color": color, "production_rate": setting.0, "production_type": setting.1 }));
        }
        frames.insert(frame.to_string(), Value::Object(commands));
    }
    Some(frames)
}

/// Reads a gzip or plain JSON file.
pub fn read_json_file(path: &Path) -> Result<Value, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?;
    parse_replay_bytes(&bytes)
}

pub fn parse_replay_bytes(bytes: &[u8]) -> Result<Value, String> {
    let decoded;
    let data = if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        let mut out = Vec::new();
        GzDecoder::new(bytes).read_to_end(&mut out).map_err(|e| format!("The replay could not be decompressed: {e}"))?;
        decoded = out;
        &decoded[..]
    } else {
        bytes
    };
    let mut root: Value = serde_json::from_slice(data).map_err(|e| format!("The replay is not valid JSON: {e}"))?;
    // Only 1.5.1 needs the gzip time to tell its builds apart. Recompressing a
    // replay of an earlier game must not change how it plays.
    if text(&root, "version") == Some("1.5.1") && number(&root, "recorded").is_none_or(|time| time <= 0.0) {
        if let Some(time) = gzip_time(bytes) {
            root["recorded"] = Value::from(time);
        }
    }
    Ok(root)
}

/// The time a gzip file was written (its header's MTIME), when it gives one.
pub fn gzip_time(bytes: &[u8]) -> Option<u32> {
    if bytes.len() < 10 || bytes[0] != 0x1f || bytes[1] != 0x8b {
        return None;
    }
    Some(u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]])).filter(|&time| time != 0)
}

/// int.TryParse with NumberStyles.Integer: surrounding white space and a sign.
fn parse_int(text: &str) -> Option<i32> {
    let text = text.trim();
    let digits = text.strip_prefix(['+', '-']).unwrap_or(text);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

pub fn text<'a>(value: &'a Value, name: &str) -> Option<&'a str> {
    value.as_object()?.get(name)?.as_str()
}

fn number(value: &Value, name: &str) -> Option<f64> {
    value.get(name)?.as_f64().filter(|n| n.is_finite())
}

fn array(value: &Value) -> Result<&Vec<Value>, String> {
    value.as_array().ok_or_else(|| "The requested operation requires an element of type 'Array'.".to_string())
}

fn double(value: &Value) -> Result<f64, String> {
    value.as_f64().ok_or_else(|| "The requested operation requires an element of type 'Number'.".to_string())
}

fn int32(value: &Value) -> Result<i32, String> {
    value.as_i64().and_then(|n| i32::try_from(n).ok()).ok_or_else(|| "The requested operation requires an element of type 'Number' that fits an integer.".to_string())
}

fn point(value: &Value) -> Result<Vec2, String> {
    let values = array(value)?;
    if values.len() < 2 {
        return Err("Index was outside the bounds of the array.".into());
    }
    Ok(Vec2::new(double(&values[0])?, double(&values[1])?))
}
