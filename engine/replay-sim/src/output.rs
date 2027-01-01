//! The JSONL state records and the compact playback chunks (docs/replay-frames.md).

use crate::geom::Vec2;
use crate::hill::{Score, NEUTRAL};
use crate::replay::UnitType;
use crate::sim::{RunOptions, Simulator};
use crate::territory::Polygons;
use crate::territory::Territory;
use flate2::write::DeflateEncoder;
use flate2::Compression;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
use std::io::{self, Write};

pub const FRAME_MAGIC: &[u8; 8] = b"WODFRM1\n";
pub const STATIC_RECORD: u8 = 1;
pub const CHUNK_RECORD: u8 = 2;
/// Binary frames with compact outlines and directions (docs/replay-frames.md). The
/// first binary format (1) is still written by mass-sim and read by the player.
const BINARY_FRAMES: u8 = 4;
pub const CHUNK_FRAMES: usize = 60;
// Fading deaths are drawn for 75 frames.
const DEATH_WINDOW: i32 = 100;

/// How player names reach the static record: the desktop engine draws them,
/// the browser page draws them itself.
pub type LabelRenderer = dyn Fn(&str, usize) -> Value;

pub fn number(out: &mut String, value: f64) {
    if value.is_finite() {
        let mut buffer = ryu::Buffer::new();
        let text = buffer.format_finite(value);
        out.push_str(text.strip_suffix(".0").unwrap_or(text));
    } else {
        out.push_str(if value.is_nan() { "NaN" } else if value > 0.0 { "Infinity" } else { "-Infinity" });
    }
}

fn vec(out: &mut String, value: Vec2) {
    out.push('[');
    number(out, value.x);
    out.push(',');
    number(out, value.y);
    out.push(']');
}

fn json_string(out: &mut String, value: &str) {
    out.push('"');
    for c in value.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn list<T>(out: &mut String, items: impl IntoIterator<Item = T>, mut write: impl FnMut(&mut String, T)) {
    out.push('[');
    for (i, item) in items.into_iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        write(out, item);
    }
    out.push(']');
}

fn numbers<'a>(out: &mut String, values: impl IntoIterator<Item = &'a f64>) {
    list(out, values, |out, v| number(out, *v));
}

fn integers<T: std::fmt::Display>(out: &mut String, values: impl IntoIterator<Item = T>) {
    list(out, values, |out, v| {
        let _ = write!(out, "{v}");
    });
}

/// City colors, with -1 for a neutral city, as the game numbers them.
fn colors_json(out: &mut String, colors: &[usize]) {
    integers(out, colors.iter().map(|&color| color_number(color)));
}

fn color_number(color: usize) -> i64 {
    if color == NEUTRAL { -1 } else { color as i64 }
}

/// The objectives as the last member of a core, or nothing in a match without them:
/// a side's points at a frame are its points `before`, plus one for each frame after
/// `since` and each objective it holds. Written only when a holder changes, this stays
/// small in playback chunks.
fn hill_json(score: &Score) -> String {
    let mut out = String::new();
    if score.cities.is_empty() {
        return out;
    }
    out.push_str(",\"hill\":{\"cities\":");
    integers(&mut out, &score.cities);
    out.push_str(",\"target\":");
    match score.target {
        Some(target) => {
            let _ = write!(out, "{target}");
        }
        None => out.push_str("null"),
    }
    out.push_str(",\"holders\":");
    colors_json(&mut out, &score.holders);
    let _ = write!(out, ",\"since\":{},\"before\":", score.since);
    integers(&mut out, &score.before);
    out.push('}');
    out
}

fn polygons_json(out: &mut String, contours: &[Polygons]) {
    list(out, contours, |out, side| list(out, side, |out, polygon| list(out, polygon, |out, p| vec(out, *p))));
}

/// Caches that survive between frames: the grid hash and contour JSON change only
/// when the territory does.
#[derive(Default)]
pub struct Writer {
    regions_hash: Option<(u64, String)>,
    contour_json: Option<(u64, String)>,
}

impl Writer {
    pub fn static_record(&self, sim: &Simulator, labels: &LabelRenderer) -> String {
        let replay = &sim.replay;
        let mut out = String::new();
        let _ = write!(out, "{{\"kind\":\"static\",\"static_core\":{{\"map_size\":[{},{}],\"city_positions\":", replay.map.width, replay.map.height);
        list(&mut out, &replay.map.cities, |out, c| vec(out, *c));
        out.push('}');
        out.push_str(",\"replay\":");
        out.push_str(
            &json!({
                "version": replay.version,
                "mode": replay.mode,
                "source_mode": replay.source_mode,
                "end": replay.end_tick,
                "result": replay.result,
                "player_names": replay.player_names,
            })
            .to_string(),
        );
        out.push_str(",\"simulation_profile\":");
        json_string(&mut out, replay.simulation_profile());
        out.push_str(",\"historical_rules_approximate\":");
        out.push_str(if replay.approximate_rules() { "true" } else { "false" });
        if sim.render_state {
            out.push_str(",\"render_profile\":\"wod-1.4.1-ea9225cf\",\"rendered_map_surface\":");
            json_string(&mut out, &replay.map.surface.png_base64());
            out.push_str(",\"player_labels\":");
            let teams: Vec<Value> = replay.player_labels.iter().enumerate().map(|(side, team)| Value::Array(team.iter().map(|label| labels(label, side)).collect())).collect();
            out.push_str(&Value::Array(teams).to_string());
        }
        if let Some(surface) = &replay.map.map_surface {
            out.push_str(",\"source_map_surface\":");
            json_string(&mut out, surface);
        }
        out.push('}');
        out
    }

    fn regions_hash(&mut self, sim: &Simulator) -> Option<&str> {
        let regions = sim.territory.regions.as_ref()?;
        if !matches!(&self.regions_hash, Some((version, _)) if *version == sim.territory.version) {
            let digest = Sha256::digest(regions);
            let mut hex = String::with_capacity(64);
            for byte in digest {
                let _ = write!(hex, "{byte:02x}");
            }
            self.regions_hash = Some((sim.territory.version, hex));
        }
        self.regions_hash.as_ref().map(|(_, hash)| hash.as_str())
    }

    fn contour_json(&mut self, sim: &mut Simulator) -> &str {
        let version = sim.territory.version;
        if !matches!(&self.contour_json, Some((v, _)) if *v == version) {
            let mut out = String::new();
            polygons_json(&mut out, sim.territory.contours());
            self.contour_json = Some((version, out));
        }
        &self.contour_json.as_ref().unwrap().1
    }

    pub fn state_record(&mut self, sim: &mut Simulator, frame: i32, out: &mut String) {
        let produced = sim.take_produced_sides();
        let _ = write!(out, "{{\"kind\":\"state\",\"frame\":{frame}");
        // Keep the frequent cue fields first so the player can index them without
        // parsing the much larger simulation state. Readers still accept any order.
        let _ = write!(out, ",\"audio\":[{},{}]", sim.fight_count, produced);
        let _ = write!(out, ",\"compatibility\":{{\"deferred_orders\":{},\"pending_orders\":{}}}", sim.deferred_order_count, sim.pending_order_count());
        out.push_str(",\"dots\":[");
        let mut first = true;
        for u in sim.replay.units.iter().filter(|u| u.active) {
            if !first {
                out.push(',');
            }
            first = false;
            let _ = write!(out, "{{\"id\":{},\"position\":", u.id);
            vec(out, u.position);
            let _ = write!(out, ",\"color\":{},\"type\":\"{}\",\"health\":", u.owner, u.kind.name());
            number(out, u.health.max(0.0));
            out.push_str(",\"max_health\":");
            number(out, u.max_health);
            out.push_str(",\"morale\":");
            number(out, u.morale);
            let _ = write!(out, ",\"water_timer\":{},\"ship_timer\":{},\"in_city\":{},\"healing\":{},\"zrtyqz\":", u.water_timer, u.ship_timer, u.in_city, u.healing);
            json_string(out, u.terrain);
            out.push_str(",\"damage_received\":");
            number(out, u.damage_received);
            let _ = write!(out, ",\"objective_frame\":{},\"stuck_timer\":{},\"path\":", u.objective_frame, u.stuck_timer);
            let start = out.len();
            list(out, u.remaining_path(), |out, p| vec(out, *p));
            let path = out[start..].to_string();
            out.push_str(",\"znmqz\":");
            out.push_str(&path);
            out.push_str(",\"target\":");
            if u.target_id < 0 {
                out.push_str("null");
            } else {
                let _ = write!(out, "{}", u.target_id);
            }
            let _ = write!(out, ",\"fighting\":{},\"speed\":", u.fighting);
            number(out, u.speed);
            let _ = write!(out, ",\"ship\":{}}}", u.ship);
        }
        let _ = write!(out, "],\"core\":{{\"frame\":{frame},\"winner\":");
        match sim.economy.winner {
            Some(w) => {
                let _ = write!(out, "{w}");
            }
            None => out.push_str("null"),
        }
        out.push_str(",\"economy\":");
        economy_json(sim, out);
        out.push_str(",\"dead_dots\":");
        list(out, &sim.deaths, |out, d| {
            let _ = write!(out, "{{\"frame\":{},\"position\":", d.frame);
            vec(out, d.position);
            let _ = write!(out, ",\"color\":{},\"type\":\"{}\",\"ship\":{}}}", d.color, d.kind.name(), d.ship);
        });
        out.push_str(",\"casualties\":");
        integers(out, &sim.casualties);
        out.push_str(",\"troop_casualties\":");
        integers(out, &sim.troop_casualties);
        out.push_str(",\"strength\":");
        integers(out, &sim.strength);
        let _ = write!(out, ",\"psrandom\":{{\"state\":{}}}", sim.rng.0);
        out.push_str(",\"capitals\":");
        capitals_json(sim, out);
        out.push_str(",\"city_positions\":");
        list(out, &sim.replay.map.cities, |out, c| vec(out, *c));
        out.push_str(",\"regions_sha256\":");
        match self.regions_hash(sim) {
            Some(hash) => json_string(out, hash),
            None => out.push_str("null"),
        }
        out.push_str(",\"cities\":");
        list(out, sim.replay.map.cities.iter().zip(&sim.territory.city_colors), |out, (city, color)| {
            out.push_str("{\"position\":");
            vec(out, *city);
            let _ = write!(out, ",\"color\":{},\"flag_offset\":[9,-13]}}", color_number(*color));
        });
        out.push_str(",\"centres\":");
        centres_json(sim, out);
        out.push_str(&hill_json(&sim.territory.score));
        out.push_str(",\"alive_dots\":");
        integers(out, sim.replay.units.iter().filter(|u| u.alive()).map(|u| u.id));
        out.push('}');
        if sim.render_state {
            out.push_str(",\"render\":{\"contours\":");
            if sim.territory.regions.is_none() {
                out.push_str("[]");
            } else {
                out.push_str(self.contour_json(sim));
            }
            out.push_str(",\"directions\":");
            list(out, sim.replay.units.iter().filter(|u| u.active), |out, u| {
                let _ = write!(out, "{{\"id\":{},\"facing\":", u.id);
                vec(out, u.facing);
                out.push_str(",\"first_visual\":");
                vec(out, u.first_visual_direction);
                out.push_str(",\"visual\":");
                vec(out, u.visual_direction);
                out.push_str(",\"first_vibration\":");
                number(out, u.first_vibration);
                out.push_str(",\"second_vibration\":");
                number(out, u.second_vibration);
                out.push('}');
            });
            out.push('}');
        }
        out.push('}');
    }
}

/// Each side's label position, or null for a side without territory.
fn centres_json(sim: &Simulator, out: &mut String) {
    list(out, sim.territory.centre_points(), |out, c| match c {
        Some(c) => vec(out, c),
        None => out.push_str("null"),
    });
}

fn type_names(out: &mut String, kinds: &[UnitType]) {
    list(out, kinds, |out, k| json_string(out, k.name()));
}

/// The economy of a state record, as `{"fields":{...}}`.
pub fn economy_json(sim: &Simulator, out: &mut String) {
    let e = &sim.economy;
    let replay = &sim.replay;
    out.push_str("{\"fields\":{\"zyuixz\":");
    list(out, replay.colors(), |out, c| json_string(out, c));
    out.push_str(",\"zrtyz\":");
    numbers(out, &e.funds);
    out.push_str(",\"city_count\":");
    integers(out, &e.city_count);
    out.push_str(",\"industrial_zone\":");
    list(out, &e.industrial_zones, |out, zone| integers(out, zone));
    out.push_str(",\"production_queue\":");
    type_names(out, &e.production_queue);
    out.push_str(",\"production_rate\":");
    numbers(out, &e.production_rates);
    out.push_str(",\"dot_enc\":");
    if e.has_paid {
        list(out, &e.dot_groups, |out, groups| list(out, groups, |out, g| integers(out, g)));
    } else {
        out.push_str("[]");
    }
    out.push_str(",\"city_enc\":");
    if e.has_paid {
        list(out, &e.city_groups, |out, groups| list(out, groups, |out, g| integers(out, g)));
    } else {
        out.push_str("[]");
    }
    out.push_str(",\"zasdxz\":");
    list(out, &e.balances, |out, b| numbers(out, b));
    if replay.legacy_production {
        out.push_str(",\"price\":{\"infantry\":200,\"tank\":400},\"production_ratio\":");
        list(out, &e.production_ratios, |out, r| match r {
            Some(r) => number(out, *r),
            None => out.push_str("null"),
        });
    } else {
        out.push_str(",\"price\":{\"infantry\":200,\"tank\":400,\"motorised\":400},\"production_type\":");
        type_names(out, &e.production_types);
        out.push_str(if replay.experimental() { ",\"available_units\":[\"infantry\",\"tank\",\"motorised\"]" } else { ",\"available_units\":[\"infantry\",\"tank\"]" });
    }
    out.push_str("}}");
}

fn capitals_json(sim: &Simulator, out: &mut String) {
    let cities = &sim.replay.map.cities;
    list(
        out,
        sim.economy.capitals.iter().enumerate().filter(|(_, &city)| sim.economy.is_city(city, &sim.territory)),
        |out, (side, &city)| {
            out.push_str("{\"position\":");
            vec(out, cities[city as usize]);
            let _ = write!(out, ",\"color\":{side},\"city_index\":{city}}}");
        },
    );
}

/// Writes the JSONL output: the static record, then one state record per sampled frame.
pub fn write_jsonl(sim: &mut Simulator, options: &RunOptions, labels: &LabelRenderer, output: &mut dyn Write) -> io::Result<u64> {
    let mut writer = Writer::default();
    sim.render_state = options.render_state;
    let mut line = writer.static_record(sim, labels);
    line.push('\n');
    output.write_all(line.as_bytes())?;
    let mut frames = 0u64;
    let mut buffer = io::BufWriter::with_capacity(1 << 16, output);
    sim.run(options, |sim, frame| {
        line.clear();
        writer.state_record(sim, frame, &mut line);
        line.push('\n');
        buffer.write_all(line.as_bytes())?;
        if frame == 0 {
            buffer.flush()?;
        }
        frames += 1;
        Ok::<(), io::Error>(())
    })?;
    buffer.flush()?;
    Ok(frames)
}

/// Each side's troops, in hundreds, at every sampled frame after the first, as
/// one JSON object: `{"frames":end,"every":n,"strength":[[side 0...],...]}`.
/// A full-precision digest of the simulation every `sample_every` frames, one line
/// each: every unit field, funds, the generator, territory and labels. For checking
/// that a change to the engine leaves the simulation exactly as it was.
pub fn write_hashes(sim: &mut Simulator, options: &RunOptions, output: &mut dyn Write) -> io::Result<u64> {
    let options = RunOptions { render_state: true, ..*options };
    let mut written = 0u64;
    sim.run(&options, |sim, frame| {
        let mut hash: u64 = 0xcbf29ce484222325;
        let mut mix = |value: u64| {
            hash ^= value;
            hash = hash.wrapping_mul(0x100000001b3);
            hash ^= hash >> 29;
        };
        mix(sim.replay.units.len() as u64);
        for u in &sim.replay.units {
            for v in [u.position.x, u.position.y, u.health, u.morale, u.damage_received, u.speed, u.previous_position.x, u.previous_position.y, u.facing.x, u.facing.y, u.visual_direction.x, u.visual_direction.y, u.first_visual_direction.x, u.first_visual_direction.y, u.first_vibration, u.second_vibration] {
                mix(v.to_bits());
            }
            for v in [u.active, u.destroyed, u.fighting, u.ship, u.in_city, u.healing, u.retreating, u.retreated, u.had_objective, u.ship_land_blocked] {
                mix(v as u64);
            }
            for v in [u.stuck_timer, u.objective_frame, u.water_timer, u.ship_timer, u.target_id, u.path_index as i32, u.path.len() as i32] {
                mix(v as u32 as u64);
            }
            for p in u.remaining_path() {
                mix(p.x.to_bits());
                mix(p.y.to_bits());
            }
        }
        for v in sim.economy.funds.iter() {
            mix(v.to_bits());
        }
        mix(sim.rng.0 as u64);
        for v in sim.strength.iter().chain(&sim.troop_casualties).chain(&sim.casualties) {
            mix(*v as u32 as u64);
        }
        mix(sim.deaths.len() as u64);
        if let Some(regions) = &sim.territory.regions {
            for chunk in regions.chunks(8) {
                let mut word = 0u64;
                for (k, &b) in chunk.iter().enumerate() {
                    word |= (b as u64) << (8 * k);
                }
                mix(word);
            }
        }
        for c in &sim.territory.city_colors {
            mix(*c as u64);
        }
        for c in &sim.territory.centres {
            mix(c.map(|(x, y)| (x * 65536 + y) as u64).unwrap_or(u64::MAX));
        }
        let line = format!("{frame} {hash:016x}\n");
        written += line.len() as u64;
        output.write_all(line.as_bytes())
    })?;
    Ok(written)
}

pub fn write_troops(sim: &mut Simulator, options: &RunOptions, output: &mut dyn Write) -> io::Result<u64> {
    let mut strength = vec![Vec::new(); sim.replay.side_count()];
    let mut last = 0;
    sim.run(options, |sim, frame| {
        if frame > 0 {
            for (side, values) in strength.iter_mut().enumerate() {
                values.push(sim.strength.get(side).copied().unwrap_or(0));
            }
            last = frame;
        }
        Ok::<(), io::Error>(())
    })?;
    let record = json!({ "frames": last, "every": options.sample_every, "strength": strength });
    output.write_all(record.to_string().as_bytes())?;
    output.write_all(b"\n")?;
    Ok(strength.first().map_or(0, |values| values.len() as u64))
}

pub fn write_record(output: &mut dyn Write, kind: u8, payload: &[u8]) -> io::Result<()> {
    let mut header = [0u8; 5];
    header[0] = kind;
    header[1..].copy_from_slice(&(payload.len() as u32).to_le_bytes());
    output.write_all(&header)?;
    output.write_all(payload)
}

/// A unit's record in a frame, without its id and route.
const BODY: usize = 46;

#[derive(Default)]
struct ChunkBuilder {
    frames: Vec<u8>,
    header: Vec<(i32, i32, i32)>,
    // What the previous frame of this chunk carried, by unit id, with the chunk
    // (`generation`) it was written in.
    paths: Vec<(u64, Vec<Vec2>)>,
    contours: Option<Option<u64>>,
    // The side versions of the outlines written earlier in this chunk.
    side_contours: Vec<u64>,
    // Each unit's last record in this chunk, without its id and route.
    bodies: Vec<(u64, [u8; BODY])>,
    generation: u64,
    alive: Vec<usize>,
    core: String,
    // The core JSON up to its city colors, and what it was made from.
    head: String,
    head_key: Option<CoreKey>,
    // Chunks are written with their frames not yet deflated (`write_raw_chunks`).
    raw: bool,
    deaths: usize,
    // Bytes of the frames that were written completely.
    complete: usize,
}

impl ChunkBuilder {
    fn flush(&mut self, output: &mut dyn Write) -> io::Result<()> {
        if let Some((mut prefix, frames)) = self.take() {
            if self.raw {
                prefix.extend_from_slice(&frames);
                write_record(output, CHUNK_RECORD, &prefix)?;
            } else {
                write_record(output, CHUNK_RECORD, &compress(prefix, &frames)?)?;
            }
            output.flush()?;
        }
        Ok(())
    }

    /// The chunk's header, for frames written elsewhere; the builder starts the next chunk.
    #[cfg(not(target_arch = "wasm32"))]
    fn take_prefix(&mut self) -> Option<Vec<u8>> {
        if self.header.is_empty() {
            return None;
        }
        let mut prefix = Vec::with_capacity(5 + self.header.len() * 12);
        prefix.push(BINARY_FRAMES);
        prefix.extend_from_slice(&(self.header.len() as u32).to_le_bytes());
        for row in &self.header {
            prefix.extend_from_slice(&(row.0 as u32).to_le_bytes());
        }
        for row in &self.header {
            prefix.extend_from_slice(&(row.1 as u32).to_le_bytes());
        }
        for row in &self.header {
            prefix.extend_from_slice(&(row.2 as u32).to_le_bytes());
        }
        self.header.clear();
        Some(prefix)
    }

    /// The chunk's header and its frames, to compress; the builder starts the next chunk.
    fn take(&mut self) -> Option<(Vec<u8>, Vec<u8>)> {
        if self.header.is_empty() {
            return None;
        }
        // A frame that failed while it was being written is left out.
        self.frames.truncate(self.complete);
        let mut prefix = Vec::with_capacity(5 + self.header.len() * 12);
        prefix.push(BINARY_FRAMES);
        prefix.extend_from_slice(&(self.header.len() as u32).to_le_bytes());
        for row in &self.header {
            prefix.extend_from_slice(&(row.0 as u32).to_le_bytes());
        }
        for row in &self.header {
            prefix.extend_from_slice(&(row.1 as u32).to_le_bytes());
        }
        for row in &self.header {
            prefix.extend_from_slice(&(row.2 as u32).to_le_bytes());
        }
        let frames = std::mem::replace(&mut self.frames, Vec::with_capacity(self.complete + self.complete / 8));
        self.header.clear();
        self.complete = 0;
        Some((prefix, frames))
    }
}

/// A chunk record's payload: the header, then the deflated frames.
/// Bytes deflated as chunk frames are (raw deflate, fast).
pub fn deflate(bytes: &[u8]) -> io::Result<Vec<u8>> {
    compress(Vec::new(), bytes)
}

fn compress(prefix: Vec<u8>, frames: &[u8]) -> io::Result<Vec<u8>> {
    let mut deflate = DeflateEncoder::new(prefix, Compression::fast());
    deflate.write_all(frames)?;
    deflate.finish()
}

trait Put {
    fn i16(&mut self, v: i16);
    fn u8(&mut self, v: u8);
    fn u16(&mut self, v: u16);
    fn u32(&mut self, v: u32);
    fn f32(&mut self, v: f64);
}

impl Put for Vec<u8> {
    fn i16(&mut self, v: i16) {
        self.extend_from_slice(&v.to_le_bytes());
    }
    fn u8(&mut self, v: u8) {
        self.push(v);
    }
    fn u16(&mut self, v: u16) {
        self.extend_from_slice(&v.to_le_bytes());
    }
    fn u32(&mut self, v: u32) {
        self.extend_from_slice(&v.to_le_bytes());
    }
    fn f32(&mut self, v: f64) {
        self.extend_from_slice(&(v as f32).to_le_bytes());
    }
}

/// A frame's units and deaths, into `w`.
fn write_units(sim: &Simulator, chunk: &mut ChunkBuilder, frame: i32, key: bool, w: &mut Vec<u8>) {
    w.u32(frame as u32);
    sim.alive_ids(&mut chunk.alive);
    w.u16(chunk.alive.len() as u16);
    if chunk.bodies.len() < sim.replay.units.len() {
        chunk.bodies.resize(sim.replay.units.len(), (0, [0; BODY]));
        chunk.paths.resize_with(sim.replay.units.len(), || (0, Vec::new()));
    }
    let generation = chunk.generation;
    for &id in &chunk.alive {
        let u = &sim.replay.units[id];
        w.u16(u.id as u16);
        let mut body = [0u8; BODY];
        let mut at = 0;
        let mut put = |bytes: &[u8]| {
            body[at..at + bytes.len()].copy_from_slice(bytes);
            at += bytes.len();
        };
        put(&[u.owner as u8, u.kind.index() as u8, (u.ship as u8) | ((u.in_city as u8) << 1) | ((u.healing as u8) << 2), terrain_code(u.terrain)]);
        put(&(u.water_timer.clamp(0, u16::MAX as i32) as u16).to_le_bytes());
        put(&(u.ship_timer.clamp(0, u16::MAX as i32) as u16).to_le_bytes());
        put(&(u.position.x as f32).to_le_bytes());
        put(&(u.position.y as f32).to_le_bytes());
        // Health picks the unit's sprite at exact thresholds, so it keeps full precision.
        put(&u.health.to_le_bytes());
        put(&(u.max_health as f32).to_le_bytes());
        put(&(u.morale as f32).to_le_bytes());
        // Directions are unit vectors and vibrations are -1, 0 or 1 over 1.5: they
        // only turn and shake the drawings, so they are stored small.
        for v in [u.facing.x, u.facing.y, u.first_visual_direction.x, u.first_visual_direction.y, u.visual_direction.x, u.visual_direction.y] {
            put(&((v.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes());
        }
        put(&[(u.first_vibration * 1.5).round() as i8 as u8, (u.second_vibration * 1.5).round() as i8 as u8]);
        // A unit that did not change since its last record in this chunk is one byte.
        let previous = &mut chunk.bodies[id];
        let same = previous.0 == generation && previous.1 == body;
        w.u8(same as u8);
        if !same {
            w.extend_from_slice(&body);
            *previous = (generation, body);
        }
        let path = u.remaining_path();
        let previous = &mut chunk.paths[id];
        if previous.0 == generation && previous.1.as_slice() == path {
            w.u16(u16::MAX);
        } else {
            previous.0 = generation;
            previous.1.clear();
            previous.1.extend_from_slice(path);
            w.u16(path.len() as u16);
            for p in path {
                w.f32(p.x);
                w.f32(p.y);
            }
        }
    }
    
    // A complete frame carries the deaths that are still fading; the others add new ones.
    let recent: Vec<_> = if key {
        sim.deaths.iter().filter(|d| frame - d.frame < DEATH_WINDOW).copied().collect()
    } else {
        sim.deaths[chunk.deaths.min(sim.deaths.len())..].to_vec()
    };
    chunk.deaths = sim.deaths.len();
    w.u16(recent.len() as u16);
    for d in &recent {
        w.u32(d.frame as u32);
        w.u8(d.color as u8);
        w.u8(d.kind.index() as u8);
        w.u8(d.ship as u8);
        w.f32(d.position.x);
        w.f32(d.position.y);
    }
}

fn write_frame(sim: &mut Simulator, chunk: &mut ChunkBuilder, frame: i32) {
    let key = chunk.header.is_empty();
    if key {
        // A new chunk starts afresh: records of earlier chunks no longer count.
        chunk.generation += 1;
        chunk.side_contours.clear();
    }
    let mut w = std::mem::take(&mut chunk.frames);
    write_units(sim, chunk, frame, key, &mut w);
    chunk.frames = w;
    let contours = sim.territory.regions.as_ref().map(|_| sim.territory.version);
    let mut core = cached_head(sim, chunk).to_owned();
    colors_json(&mut core, &sim.territory.city_colors);
    core.push_str(",\"centres\":");
    centres_json(sim, &mut core);
    core.push_str(&hill_json(&sim.territory.score));
    core.push('}');
    let contours_changed = key || chunk.contours != Some(contours);
    let core_changed = key || core != chunk.core;
    let w = &mut chunk.frames;
    w.u8((contours_changed as u8) | ((core_changed as u8) << 1));
    if contours_changed {
        chunk.contours = Some(contours);
        if contours.is_some() {
            let versions = sim.territory.side_versions.clone();
            let polygons = sim.territory.contours();
            w.u8(polygons.len() as u8);
            chunk.side_contours.resize(polygons.len(), u64::MAX);
            for (side, polygons) in polygons.iter().enumerate() {
                // A side whose cells did not change keeps the outline written before.
                let fresh = chunk.side_contours[side] != versions[side];
                w.u8(fresh as u8);
                if !fresh {
                    continue;
                }
                chunk.side_contours[side] = versions[side];
                w.u16(polygons.len() as u16);
                for polygon in polygons {
                    // Points are multiples of 2.5 px, so they are exact as counts of 2.5.
                    // Neighbouring sides share these vertices exactly; front lines match them.
                    w.u32(polygon.len() as u32);
                    for p in polygon {
                        w.i16(half_steps(p.x));
                        w.i16(half_steps(p.y));
                    }
                }
            }
        } else {
            w.u8(0);
        }
    }
    if core_changed {
        w.u32(core.len() as u32);
        w.extend_from_slice(core.as_bytes());
        chunk.core = core;
    }
}

/// The territory grid's changes since the previous written frame.
enum GridChanges {
    /// The grid was made afresh.
    Full(Vec<u8>),
    /// (cell, old side, new side), in order.
    Cells(Vec<(u32, u8, u8)>),
}

/// A frame for the writer thread: its units and deaths, and its core JSON up to the
/// city colors. The writer adds what comes from the territory.
struct FrameParts {
    frame: i32,
    units: Vec<u8>,
    core_head: String,
    key: bool,
}

fn frame_parts(sim: &mut Simulator, chunk: &mut ChunkBuilder, frame: i32) -> FrameParts {
    let key = chunk.header.is_empty();
    if key {
        chunk.generation += 1;
    }
    let mut units = Vec::with_capacity(chunk.alive.len() * 52 + 64);
    write_units(sim, chunk, frame, key, &mut units);
    let core_head = cached_head(sim, chunk).to_owned();
    FrameParts { frame, units, core_head, key }
}

/// What a tick's territory update leaves for the frames after it.
struct TerritoryState {
    tick: i32,
    changes: GridChanges,
    /// The grid's version, None before the first update.
    version: Option<u64>,
    /// The city colors as JSON, or None when they are the ones sent before.
    city_colors: Option<String>,
    /// The objectives as JSON (`hill_json`), or None when they are as sent before.
    hill: Option<String>,
    labels: Labels,
}

/// A territory state's labels: placed already, or to be placed from the grid.
enum Labels {
    /// The label points as JSON (`centres_json`).
    Text(String),
    /// The sides whose labels are placed at this update (`Territory::defer_labels`).
    Place(Vec<bool>),
}

fn territory_state(territory: &mut Territory, tick: i32) -> TerritoryState {
    let changes = if std::mem::take(&mut territory.reset) {
        territory.changes.clear();
        GridChanges::Full(territory.regions.clone().unwrap_or_default())
    } else {
        GridChanges::Cells(std::mem::take(&mut territory.changes))
    };
    let city_colors = (territory.colors_sent.as_ref() != Some(&territory.city_colors)).then(|| {
        territory.colors_sent = Some(territory.city_colors.clone());
        let mut text = String::new();
        colors_json(&mut text, &territory.city_colors);
        text
    });
    let hill = (territory.score_sent != Some(territory.score.since)).then(|| {
        territory.score_sent = Some(territory.score.since);
        hill_json(&territory.score)
    });
    let labels = if territory.defer_labels { Labels::Place(std::mem::take(&mut territory.placed)) } else { Labels::Text(centres_text(&territory.centres)) };
    TerritoryState { tick, changes, version: territory.regions.as_ref().map(|_| territory.version), city_colors, hill, labels }
}

/// Label cells as the label points of `centres_json`.
fn centres_text(centres: &[Option<(usize, usize)>]) -> String {
    let mut out = String::new();
    list(&mut out, centres, |out, c| match c {
        Some((x, y)) => vec(out, Vec2::new(*x as f64 * 10.0 + 5.0, *y as f64 * 10.0 + 5.0)),
        None => out.push_str("null"),
    });
    out
}

/// Follows the territory grid from its changes and writes the outline sections of
/// frames as `write_frame` does from the territory: the same outlines (from the same
/// column segments), the same sides marked fresh.
struct OutlineWriter {
    width: usize,
    height: usize,
    sides: usize,
    regions: Option<Vec<u8>>,
    columns: Vec<Vec<u32>>,
    rows: Vec<Vec<u32>>,
    segments: Vec<Vec<Vec<crate::contours::Segment>>>,
    stale: Vec<Vec<bool>>,
    /// Counts changes to each side's cells, and the count each side's outline was
    /// last written at in this chunk.
    versions: Vec<u64>,
    written: Vec<u64>,
}

impl OutlineWriter {
    fn new(width: usize, height: usize, sides: usize) -> OutlineWriter {
        OutlineWriter {
            width,
            height,
            sides,
            regions: None,
            columns: vec![vec![0; width]; sides],
            rows: vec![vec![0; height]; sides],
            segments: vec![vec![Vec::new(); width + 1]; sides],
            stale: vec![vec![true; width + 1]; sides],
            versions: vec![0; sides],
            written: vec![u64::MAX; sides],
        }
    }

    fn apply(&mut self, changes: GridChanges) {
        let h = self.height;
        match changes {
            GridChanges::Full(regions) => {
                for side in 0..self.sides {
                    self.columns[side].fill(0);
                    self.rows[side].fill(0);
                    self.stale[side].fill(true);
                    self.versions[side] += 1;
                }
                for (i, &owner) in regions.iter().enumerate() {
                    if (owner as usize) < self.sides {
                        self.columns[owner as usize][i / h] += 1;
                        self.rows[owner as usize][i % h] += 1;
                    }
                }
                self.regions = Some(regions);
            }
            GridChanges::Cells(cells) => {
                if cells.is_empty() {
                    return;
                }
                let regions = self.regions.as_mut().expect("cell changes follow a full grid");
                let mut touched = vec![false; self.sides];
                for (i, old, new) in cells {
                    regions[i as usize] = new;
                    let x = i as usize / h;
                    for side in [old as usize, new as usize] {
                        if side < self.sides {
                            touched[side] = true;
                            self.stale[side][x] = true;
                            self.stale[side][x + 1] = true;
                        }
                    }
                    let y = i as usize % h;
                    if (old as usize) < self.sides {
                        self.columns[old as usize][x] -= 1;
                        self.rows[old as usize][y] -= 1;
                    }
                    if (new as usize) < self.sides {
                        self.columns[new as usize][x] += 1;
                        self.rows[new as usize][y] += 1;
                    }
                }
                for side in 0..self.sides {
                    if touched[side] {
                        self.versions[side] += 1;
                    }
                }
            }
        }
    }

    fn write(&mut self, key: bool, w: &mut Vec<u8>) {
        let Some(regions) = &self.regions else {
            w.u8(0);
            return;
        };
        if key {
            self.written.fill(u64::MAX);
        }
        w.u8(self.sides as u8);
        for side in 0..self.sides {
            // A side whose cells did not change keeps the outline written before.
            let fresh = self.written[side] != self.versions[side];
            w.u8(fresh as u8);
            if !fresh {
                continue;
            }
            self.written[side] = self.versions[side];
            let columns = &self.columns[side];
            let polygons = match columns.iter().position(|&c| c > 0) {
                Some(x0) => {
                    let last = (columns.iter().rposition(|&c| c > 0).unwrap() + 1).min(self.width);
                    for x in x0..=last {
                        if self.stale[side][x] {
                            crate::contours::column_segments(regions, side as u8, self.width, self.height, x, &mut self.segments[side][x]);
                            self.stale[side][x] = false;
                        }
                    }
                    crate::contours::assemble(&self.segments[side][x0..=last], side as u8, self.width, self.height)
                }
                None => Vec::new(),
            };
            w.u16(polygons.len() as u16);
            for polygon in &polygons {
                w.u32(polygon.len() as u32);
                for p in polygon {
                    w.i16(half_steps(p.x));
                    w.i16(half_steps(p.y));
                }
            }
        }
    }
}

/// The browser's split output (`write_raw_chunks`): each chunk record holds the
/// header, then a body of items for a second worker to finish (`Split`): the
/// battlefield and first territory state once, then each frame's territory state
/// and parts. Both workers run the same release of the engine.
const SPLIT_VERSION: u8 = 1;
const SPLIT_START: u8 = 1;
const SPLIT_FRAME: u8 = 2;
/// A frame's parts without its territory state, which comes from the territory
/// worker (`write_hosted_chunks`).
const SPLIT_PARTS: u8 = 3;
/// A territory state, in the territory worker's stream (`TerritoryHost`).
const SPLIT_STATE: u8 = 4;

/// What the engine sends the territory worker (`HostedTerritory` to `TerritoryHost`).
const HOST_START: u8 = 1;
const HOST_UPDATE: u8 = 2;
const HOST_GROUPS: u8 = 3;
/// Paying asks for groups at ticks 1, 31, 61 and so on. At this tick before each,
/// the engine sends what it has and the territory worker makes the outlines groups
/// are found in, so at paying only the columns changed since are made again.
const PREPARE_TICK: i32 = 20;
/// Updates go out every this many ticks, so the territory worker keeps up.
const FLUSH_EVERY: i32 = 4;

fn put_f64(w: &mut Vec<u8>, v: f64) {
    w.extend_from_slice(&v.to_bits().to_le_bytes());
}

/// The territory in another worker (`TerritoryHost`), reached through the page:
/// updates are gathered and sent (`send`) in batches, and asking for groups sends
/// the batch with the question and waits for the answer (`ask`).
pub struct HostedTerritory<S: FnMut(&[u8]), A: FnMut(&[u8]) -> Vec<u8>> {
    batch: Vec<u8>,
    /// What the territory worker was last sent: updates send only the changes.
    influence: Vec<bool>,
    cells: Vec<(usize, crate::territory::Cell)>,
    send: S,
    ask: A,
}

impl<S: FnMut(&[u8]), A: FnMut(&[u8]) -> Vec<u8>> HostedTerritory<S, A> {
    /// Starts the territory worker's territory as `sim`'s is now, before its run.
    pub fn new(sim: &Simulator, send: S, ask: A) -> Self {
        let mut batch = Vec::new();
        batch.u8(HOST_START);
        batch.u32(sim.replay.map.width as u32);
        batch.u32(sim.replay.map.height as u32);
        batch.u8(sim.replay.side_count() as u8);
        batch.u32(sim.replay.map.cities.len() as u32);
        for city in &sim.replay.map.cities {
            put_f64(&mut batch, city.x);
            put_f64(&mut batch, city.y);
        }
        batch.u32(sim.territory.city_colors.len() as u32);
        for &color in &sim.territory.city_colors {
            batch.u32(color as u32);
        }
        batch.u8(sim.territory.cell_groups as u8);
        let score = &sim.territory.score;
        batch.u32(score.target.unwrap_or(0));
        batch.u32(score.cities.len() as u32);
        for &city in &score.cities {
            batch.u32(city as u32);
        }
        HostedTerritory { batch, send, ask, influence: Vec::new(), cells: Vec::new() }
    }
}

impl<S: FnMut(&[u8]), A: FnMut(&[u8]) -> Vec<u8>> crate::territory::RemoteTerritory for HostedTerritory<S, A> {
    fn update(&mut self, work: crate::territory::TerritoryWork) {
        let crate::territory::TerritoryWork::Update { tick, influence_units, cells } = work else {
            unreachable!("groups are asked for with `groups`")
        };
        let w = &mut self.batch;
        w.u8(HOST_UPDATE);
        w.u32(tick as u32);
        w.u32(influence_units.len() as u32);
        // The units whose influence turned on or off.
        let count_at = w.len();
        w.u32(0);
        let mut toggled = 0u32;
        for id in 0..influence_units.len().max(self.influence.len()) {
            if influence_units.get(id).copied().unwrap_or(false) != self.influence.get(id).copied().unwrap_or(false) {
                w.u32(id as u32);
                toggled += 1;
            }
        }
        w[count_at..count_at + 4].copy_from_slice(&toggled.to_le_bytes());
        // The cells by unit id: the ones gone (a side of 255), and the ones new or moved.
        let count_at = w.len();
        w.u32(0);
        let mut changed = 0u32;
        let (old, new) = (&self.cells, &cells);
        let (mut a, mut b) = (0, 0);
        while a < old.len() || b < new.len() {
            let entry = match (old.get(a), new.get(b)) {
                (Some(&(before, cell)), Some(&(now, next))) if before == now => {
                    (a, b) = (a + 1, b + 1);
                    (cell != next).then_some((now, Some(next)))
                }
                (Some(&(before, _)), Some(&(now, _))) if before < now => {
                    a += 1;
                    Some((before, None))
                }
                (Some(&(before, _)), None) => {
                    a += 1;
                    Some((before, None))
                }
                (_, Some(&(now, next))) => {
                    b += 1;
                    Some((now, Some(next)))
                }
                (None, None) => unreachable!(),
            };
            if let Some((id, cell)) = entry {
                w.u32(id as u32);
                match cell {
                    Some((side, cx, cy)) => {
                        w.u8(side as u8);
                        w.u32(cx as u32);
                        w.u32(cy as u32);
                    }
                    None => w.u8(u8::MAX),
                }
                changed += 1;
            }
        }
        w[count_at..count_at + 4].copy_from_slice(&changed.to_le_bytes());
        self.influence = influence_units;
        self.cells = cells;
        // Each tick from the preparing one on goes out alone, so the territory worker
        // has caught up when paying asks.
        if tick % FLUSH_EVERY == 0 || tick % 30 >= PREPARE_TICK || tick % 30 == 0 {
            (self.send)(w);
            w.clear();
        }
    }

    fn groups(&mut self, units: Vec<(usize, usize, Vec2)>) -> (crate::territory::Groups, Vec<usize>) {
        let w = &mut self.batch;
        w.u8(HOST_GROUPS);
        w.u32(units.len() as u32);
        for &(id, owner, position) in &units {
            w.u32(id as u32);
            w.u8(owner as u8);
            put_f64(w, position.x);
            put_f64(w, position.y);
        }
        let answer = (self.ask)(w);
        w.clear();
        let mut take = Take { bytes: &answer, at: 0 };
        let groups = (|| -> io::Result<_> {
            let mut lists = || -> io::Result<Vec<Vec<Vec<u32>>>> {
                (0..take.u32()?).map(|_| (0..take.u32()?).map(|_| (0..take.u32()?).map(|_| take.u32()).collect()).collect()).collect()
            };
            let ids = lists()?;
            let cells = lists()?;
            let colors = (0..take.u32()?).map(|_| take.u32().map(|c| c as usize)).collect::<io::Result<Vec<usize>>>()?;
            let ids = ids.into_iter().map(|a| a.into_iter().map(|b| b.into_iter().map(|c| c as usize).collect()).collect()).collect();
            let cells = cells.into_iter().map(|a| a.into_iter().map(|b| b.into_iter().map(|c| c as i32).collect()).collect()).collect();
            Ok(((ids, cells), colors))
        })();
        groups.expect("the territory worker answers")
    }
}

impl<S: FnMut(&[u8]), A: FnMut(&[u8]) -> Vec<u8>> Drop for HostedTerritory<S, A> {
    fn drop(&mut self) {
        if !self.batch.is_empty() {
            (self.send)(&self.batch);
        }
    }
}

/// The territory worker's side of `HostedTerritory`: keeps the territory, writes a
/// territory state for each update (for `Split::add_states`) and answers for groups.
#[derive(Default)]
pub struct TerritoryHost {
    territory: Option<Territory>,
    cities: Vec<Vec2>,
    /// The latest update's influencing units and cells, which updates change.
    influence: Vec<bool>,
    cells: Vec<(usize, crate::territory::Cell)>,
}

impl TerritoryHost {
    /// Applies a batch, adding the states to `states`. Returns the answer when the
    /// batch asks for groups.
    pub fn feed(&mut self, bytes: &[u8], states: &mut Vec<u8>) -> io::Result<Option<Vec<u8>>> {
        let mut take = Take { bytes, at: 0 };
        let mut answer = None;
        while take.at < bytes.len() {
            match take.u8()? {
                HOST_START => {
                    let (width, height, sides) = (take.u32()? as usize, take.u32()? as usize, take.u8()? as usize);
                    self.cities = (0..take.u32()?).map(|_| Ok(Vec2::new(take.f64()?, take.f64()?))).collect::<io::Result<_>>()?;
                    let colors = (0..take.u32()?).map(|_| take.u32().map(|c| c as usize)).collect::<io::Result<Vec<usize>>>()?;
                    // As `write_chunks_threaded` sets up its territory thread.
                    let mut territory = Territory::with_city_colors(width, height, sides, colors);
                    territory.cell_groups = take.u8()? != 0;
                    let target = Some(take.u32()?).filter(|&target| target > 0);
                    let objectives = (0..take.u32()?).map(|_| take.u32().map(|c| c as usize)).collect::<io::Result<Vec<usize>>>()?;
                    territory.score = Score::new(objectives, target, &territory.city_colors, sides);
                    territory.record_changes = true;
                    territory.reset = territory.regions.is_some();
                    (territory.colors_sent, territory.score_sent) = (None, None);
                    let initial = territory_state(&mut territory, -1);
                    states.u8(SPLIT_START);
                    states.u32(territory.width as u32);
                    states.u32(territory.height as u32);
                    states.u8(sides as u8);
                    put_centres(states, &territory.centres);
                    put_state(states, &initial);
                    territory.defer_labels = true;
                    self.territory = Some(territory);
                }
                HOST_UPDATE => {
                    let territory = self.territory.as_mut().ok_or_else(|| io::Error::other("The territory worker was not started."))?;
                    let tick = take.u32()? as i32;
                    self.influence.resize(take.u32()? as usize, false);
                    for _ in 0..take.u32()? {
                        let id = take.u32()? as usize;
                        self.influence[id] = !self.influence[id];
                    }
                    // The changes, by unit id, merged into the cells.
                    let mut cells = Vec::with_capacity(self.cells.len() + 8);
                    let mut old = self.cells.iter().copied().peekable();
                    for _ in 0..take.u32()? {
                        let id = take.u32()? as usize;
                        while let Some(&(before, cell)) = old.peek() {
                            if before >= id {
                                break;
                            }
                            cells.push((before, cell));
                            old.next();
                        }
                        if old.peek().is_some_and(|&(before, _)| before == id) {
                            old.next();
                        }
                        let side = take.u8()?;
                        if side != u8::MAX {
                            cells.push((id, (side as usize, take.u32()? as i32, take.u32()? as i32)));
                        }
                    }
                    cells.extend(old);
                    self.cells.clone_from(&cells);
                    territory.update_cells(self.influence.clone(), cells, &self.cities);
                    states.u8(SPLIT_STATE);
                    put_state(states, &territory_state(territory, tick));
                    if !territory.cell_groups && tick % 30 == PREPARE_TICK && territory.regions.is_some() {
                        territory.prepare_groups();
                    }
                }
                HOST_GROUPS => {
                    let territory = self.territory.as_mut().ok_or_else(|| io::Error::other("The territory worker was not started."))?;
                    let units = (0..take.u32()?).map(|_| Ok((take.u32()? as usize, take.u8()? as usize, Vec2::new(take.f64()?, take.f64()?)))).collect::<io::Result<Vec<_>>>()?;
                    let (ids, cells) = territory.grid_groups_of(&units, &self.cities);
                    let mut w = Vec::new();
                    w.u32(ids.len() as u32);
                    for a in &ids {
                        w.u32(a.len() as u32);
                        for b in a {
                            w.u32(b.len() as u32);
                            for &c in b {
                                w.u32(c as u32);
                            }
                        }
                    }
                    w.u32(cells.len() as u32);
                    for a in &cells {
                        w.u32(a.len() as u32);
                        for b in a {
                            w.u32(b.len() as u32);
                            for &c in b {
                                w.u32(c as u32);
                            }
                        }
                    }
                    w.u32(territory.city_colors.len() as u32);
                    for &color in &territory.city_colors {
                        w.u32(color as u32);
                    }
                    answer = Some(w);
                }
                _ => return Err(io::Error::other("The territory worker was sent an unknown item.")),
            }
        }
        Ok(answer)
    }
}

fn put_bytes(w: &mut Vec<u8>, bytes: &[u8]) {
    w.u32(bytes.len() as u32);
    w.extend_from_slice(bytes);
}

fn put_state(w: &mut Vec<u8>, state: &TerritoryState) {
    w.u32(state.tick as u32);
    match &state.changes {
        GridChanges::Full(regions) => {
            w.u8(0);
            put_bytes(w, regions);
        }
        GridChanges::Cells(cells) => {
            w.u8(1);
            w.u32(cells.len() as u32);
            for &(cell, old, new) in cells {
                w.u32(cell);
                w.u8(old);
                w.u8(new);
            }
        }
    }
    match state.version {
        Some(version) => {
            w.u8(1);
            w.extend_from_slice(&version.to_le_bytes());
        }
        None => w.u8(0),
    }
    for text in [&state.city_colors, &state.hill] {
        match text {
            Some(text) => {
                w.u8(1);
                put_bytes(w, text.as_bytes());
            }
            None => w.u8(0),
        }
    }
    match &state.labels {
        Labels::Text(text) => {
            w.u8(0);
            put_bytes(w, text.as_bytes());
        }
        Labels::Place(sides) => {
            w.u8(1);
            put_bytes(w, &sides.iter().map(|&s| s as u8).collect::<Vec<u8>>());
        }
    }
}

fn put_centres(w: &mut Vec<u8>, centres: &[Option<(usize, usize)>]) {
    w.u8(centres.len() as u8);
    for centre in centres {
        let (x, y) = centre.unwrap_or((u32::MAX as usize, u32::MAX as usize));
        w.u32(x as u32);
        w.u32(y as u32);
    }
}

struct Take<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Take<'a> {
    fn bytes(&mut self, len: usize) -> io::Result<&'a [u8]> {
        let slice = self.bytes.get(self.at..self.at + len).ok_or_else(|| io::Error::other("A split chunk ended early."))?;
        self.at += len;
        Ok(slice)
    }
    fn u8(&mut self) -> io::Result<u8> {
        Ok(self.bytes(1)?[0])
    }
    fn u32(&mut self) -> io::Result<u32> {
        Ok(u32::from_le_bytes(self.bytes(4)?.try_into().unwrap()))
    }
    fn u64(&mut self) -> io::Result<u64> {
        Ok(u64::from_le_bytes(self.bytes(8)?.try_into().unwrap()))
    }
    fn f64(&mut self) -> io::Result<f64> {
        Ok(f64::from_bits(self.u64()?))
    }
    fn block(&mut self) -> io::Result<&'a [u8]> {
        let len = self.u32()? as usize;
        self.bytes(len)
    }
    fn text(&mut self) -> io::Result<String> {
        String::from_utf8(self.block()?.to_vec()).map_err(io::Error::other)
    }
    fn state(&mut self) -> io::Result<TerritoryState> {
        let tick = self.u32()? as i32;
        let changes = match self.u8()? {
            0 => GridChanges::Full(self.block()?.to_vec()),
            _ => {
                let count = self.u32()? as usize;
                let mut cells = Vec::with_capacity(count);
                for _ in 0..count {
                    cells.push((self.u32()?, self.u8()?, self.u8()?));
                }
                GridChanges::Cells(cells)
            }
        };
        let version = if self.u8()? == 1 { Some(self.u64()?) } else { None };
        let city_colors = if self.u8()? == 1 { Some(self.text()?) } else { None };
        let hill = if self.u8()? == 1 { Some(self.text()?) } else { None };
        let labels = match self.u8()? {
            0 => Labels::Text(self.text()?),
            _ => Labels::Place(self.block()?.iter().map(|&b| b == 1).collect()),
        };
        Ok(TerritoryState { tick, changes, version, city_colors, hill, labels })
    }
    fn centres(&mut self) -> io::Result<Vec<Option<(usize, usize)>>> {
        let count = self.u8()? as usize;
        (0..count)
            .map(|_| {
                let (x, y) = (self.u32()?, self.u32()?);
                Ok((x != u32::MAX).then_some((x as usize, y as usize)))
            })
            .collect()
    }
}

/// Finishes the split chunks of `write_raw_chunks` and `write_hosted_chunks`, in
/// order: each body into the deflated frames of the chunk, as `write_chunks` writes
/// them. A hosted chunk's territory states come apart (`add_states`), and a chunk
/// whose states have not all come yet waits (`resume`).
#[derive(Default)]
pub struct Split {
    finisher: Option<Finisher>,
    states: std::collections::VecDeque<TerritoryState>,
    /// The chunk waiting for states, and where in it.
    waiting: Option<(Vec<u8>, usize)>,
    /// Leaves the frames of each chunk as they are, for `deflate` elsewhere.
    pub deflate_elsewhere: bool,
}

impl Split {
    pub fn finish(&mut self, body: &[u8]) -> io::Result<Vec<u8>> {
        self.begin(body.to_vec())?.ok_or_else(|| io::Error::other("A split chunk came before its territory."))
    }

    /// Finishes a chunk, or keeps it until its territory states come (None).
    pub fn begin(&mut self, body: Vec<u8>) -> io::Result<Option<Vec<u8>>> {
        if body.first() != Some(&SPLIT_VERSION) {
            return Err(io::Error::other("The replay engine workers are of different releases."));
        }
        self.waiting = Some((body, 1));
        self.resume()
    }

    /// Adds the territory worker's states (`TerritoryHost::feed`).
    pub fn add_states(&mut self, bytes: &[u8]) -> io::Result<()> {
        let mut take = Take { bytes, at: 0 };
        while take.at < bytes.len() {
            match take.u8()? {
                SPLIT_START => {
                    let (width, height, sides) = (take.u32()? as usize, take.u32()? as usize, take.u8()? as usize);
                    let centres = take.centres()?;
                    self.finisher = Some(Finisher::new(width, height, sides, take.state()?, centres));
                }
                SPLIT_STATE => self.states.push_back(take.state()?),
                _ => return Err(io::Error::other("A territory state is of an unknown kind.")),
            }
        }
        Ok(())
    }

    /// Goes on with the waiting chunk: its frames once it is finished, or None while
    /// it still waits.
    pub fn resume(&mut self) -> io::Result<Option<Vec<u8>>> {
        let Some((body, mut at)) = self.waiting.take() else {
            return Ok(None);
        };
        let mut waits = false;
        while at < body.len() {
            let mut take = Take { bytes: &body, at };
            match take.u8()? {
                SPLIT_START => {
                    let (width, height, sides) = (take.u32()? as usize, take.u32()? as usize, take.u8()? as usize);
                    let centres = take.centres()?;
                    self.finisher = Some(Finisher::new(width, height, sides, take.state()?, centres));
                }
                SPLIT_FRAME => {
                    let finisher = self.finisher.as_mut().ok_or_else(|| io::Error::other("A split chunk came before the first."))?;
                    finisher.advance(take.state()?);
                    let frame = take.u32()? as i32;
                    let key = take.u8()? == 1;
                    let units = take.block()?.to_vec();
                    let core_head = take.text()?;
                    finisher.frame(FrameParts { frame, units, core_head, key });
                }
                SPLIT_PARTS => {
                    let frame = take.u32()? as i32;
                    let Some(finisher) = self.finisher.as_mut() else {
                        waits = true;
                        break;
                    };
                    // The frame after a tick shows that tick's territory.
                    while finisher.state.tick < frame - 1 {
                        match self.states.pop_front() {
                            Some(state) => finisher.advance(state),
                            None => break,
                        }
                    }
                    if finisher.state.tick < frame - 1 {
                        waits = true;
                        break;
                    }
                    let key = take.u8()? == 1;
                    let units = take.block()?.to_vec();
                    let core_head = take.text()?;
                    finisher.frame(FrameParts { frame, units, core_head, key });
                }
                _ => return Err(io::Error::other("A split chunk holds an unknown item.")),
            }
            at = take.at;
        }
        if waits {
            self.waiting = Some((body, at));
            return Ok(None);
        }
        let frames = self.finisher.as_mut().map(Finisher::take_frames).unwrap_or_default();
        if self.deflate_elsewhere {
            return Ok(Some(frames));
        }
        compress(Vec::new(), &frames).map(Some)
    }
}

/// Finishes frames from their parts (`frame_parts`) and the territory states
/// (`territory_state`) as `write_frame` writes them: the outline section from the
/// grid's changes, then the core with the territory's city colors and centres.
/// Native builds do this on a thread; the browser in a second worker (`Split`).
struct Finisher {
    outlines: OutlineWriter,
    state: TerritoryState,
    /// The label cells, kept here when the territory leaves placing them to this.
    centres: Vec<Option<(usize, usize)>>,
    centres_text: String,
    city_colors: String,
    hill: String,
    scratch: crate::territory::CentreScratch,
    last_outline: Option<Option<u64>>,
    last_core: String,
    frames: Vec<u8>,
}

impl Finisher {
    /// From the territory state the run starts with and its label cells.
    fn new(width: usize, height: usize, sides: usize, initial: TerritoryState, centres: Vec<Option<(usize, usize)>>) -> Finisher {
        let centres_text = centres_text(&centres);
        let mut finisher = Finisher {
            outlines: OutlineWriter::new(width, height, sides),
            state: TerritoryState { tick: initial.tick, changes: GridChanges::Cells(Vec::new()), version: None, city_colors: None, hill: None, labels: Labels::Place(Vec::new()) },
            city_colors: String::new(),
            hill: String::new(),
            centres,
            centres_text,
            scratch: Default::default(),
            last_outline: None,
            last_core: String::new(),
            frames: Vec::new(),
        };
        finisher.advance(initial);
        finisher
    }

    /// Moves on to the next territory state: its grid changes, then its labels.
    fn advance(&mut self, mut next: TerritoryState) {
        self.outlines.apply(std::mem::replace(&mut next.changes, GridChanges::Cells(Vec::new())));
        match std::mem::replace(&mut next.labels, Labels::Place(Vec::new())) {
            Labels::Text(text) => self.centres_text = text,
            Labels::Place(sides) if sides.contains(&true) => {
                if let Some(regions) = &self.outlines.regions {
                    let grid = crate::territory::LabelGrid { regions, height: self.outlines.height, column_counts: &self.outlines.columns, row_counts: &self.outlines.rows };
                    crate::territory::place_centres(&grid, &sides, &mut self.centres, &mut self.scratch);
                    self.centres_text = centres_text(&self.centres);
                }
            }
            Labels::Place(_) => {}
        }
        if let Some(text) = next.city_colors.take() {
            self.city_colors = text;
        }
        if let Some(text) = next.hill.take() {
            self.hill = text;
        }
        self.state = next;
    }

    /// A frame showing the current territory state.
    fn frame(&mut self, parts: FrameParts) {
        let state = &self.state;
        let mut core = parts.core_head;
        core.push_str(&self.city_colors);
        core.push_str(",\"centres\":");
        core.push_str(&self.centres_text);
        core.push_str(&self.hill);
        core.push('}');
        let outline = parts.key || self.last_outline != Some(state.version);
        let core_changed = parts.key || core != self.last_core;
        let frames = &mut self.frames;
        frames.extend_from_slice(&parts.units);
        frames.u8((outline as u8) | ((core_changed as u8) << 1));
        if outline {
            self.last_outline = Some(state.version);
            self.outlines.write(parts.key, frames);
        }
        if core_changed {
            frames.u32(core.len() as u32);
            frames.extend_from_slice(core.as_bytes());
            self.last_core = core;
        }
    }

    /// The frames finished since the last call.
    fn take_frames(&mut self) -> Vec<u8> {
        let next = Vec::with_capacity(self.frames.capacity());
        std::mem::replace(&mut self.frames, next)
    }
}

/// An outline coordinate as a count of 2.5 px.
fn half_steps(value: f64) -> i16 {
    let steps = value / 2.5;
    debug_assert!(steps == steps.round(), "outline point {value} is not a multiple of 2.5");
    steps.round() as i16
}

fn terrain_code(name: &str) -> u8 {
    match name {
        "forest" => 1,
        "sand" => 2,
        "river" => 3,
        "mountain" => 4,
        "bridge" => 5,
        "hill" => 6,
        "snow" => 7,
        "mud" => 8,
        "city" => 9,
        _ => 0,
    }
}

/// What the core JSON up to its city colors is made from, with floats by their bits.
#[derive(PartialEq)]
struct CoreKey {
    funds: Vec<u64>,
    balances: Vec<Vec<u64>>,
    zones: Vec<Vec<i32>>,
    groups: Option<Vec<Vec<Vec<i32>>>>,
    casualties: Vec<i32>,
    strength: Vec<i32>,
    capitals: Vec<i32>,
    cities: usize,
}

impl CoreKey {
    fn of(sim: &Simulator) -> CoreKey {
        let e = &sim.economy;
        let bits = |v: &[f64]| v.iter().map(|x| x.to_bits()).collect::<Vec<u64>>();
        CoreKey {
            funds: bits(&e.funds),
            balances: e.balances.iter().map(|b| bits(b)).collect(),
            zones: e.industrial_zones.clone(),
            groups: e.has_paid.then(|| e.city_groups.clone()),
            casualties: sim.troop_casualties.clone(),
            strength: sim.strength.clone(),
            capitals: e.capitals.clone(),
            cities: sim.territory.city_colors.len(),
        }
    }

    /// Whether `of(sim)` would be this, without making it.
    fn matches(&self, sim: &Simulator) -> bool {
        let e = &sim.economy;
        let same = |a: &[u64], b: &[f64]| a.len() == b.len() && a.iter().zip(b).all(|(x, y)| *x == y.to_bits());
        same(&self.funds, &e.funds)
            && self.balances.len() == e.balances.len()
            && self.balances.iter().zip(&e.balances).all(|(a, b)| same(a, b))
            && self.zones == e.industrial_zones
            && match &self.groups {
                Some(groups) => e.has_paid && *groups == e.city_groups,
                None => !e.has_paid,
            }
            && self.casualties == sim.troop_casualties
            && self.strength == sim.strength
            && self.capitals == e.capitals
            && self.cities == sim.territory.city_colors.len()
    }
}

/// `core_head`, made again only when what it is made from changed.
fn cached_head<'a>(sim: &Simulator, chunk: &'a mut ChunkBuilder) -> &'a str {
    if !chunk.head_key.as_ref().is_some_and(|key| key.matches(sim)) {
        chunk.head.clear();
        core_head(sim, &mut chunk.head);
        chunk.head_key = Some(CoreKey::of(sim));
    }
    &chunk.head
}

/// The core JSON up to its city colors: the rest comes from the territory.
fn core_head(sim: &Simulator, out: &mut String) {
    let e = &sim.economy;
    out.push_str("{\"economy\":{\"fields\":{\"zrtyz\":");
    numbers(out, &e.funds);
    out.push_str(",\"zasdxz\":");
    list(out, &e.balances, |out, b| numbers(out, b));
    out.push_str(",\"industrial_zone\":");
    list(out, &e.industrial_zones, |out, zone| integers(out, zone));
    out.push_str(",\"city_enc\":");
    if e.has_paid {
        list(out, &e.city_groups, |out, groups| list(out, groups, |out, g| integers(out, g)));
    } else {
        out.push_str("[]");
    }
    out.push_str("}},\"troop_casualties\":");
    integers(out, &sim.troop_casualties);
    out.push_str(",\"strength\":");
    integers(out, &sim.strength);
    out.push_str(",\"capitals\":");
    capitals_json(sim, out);
    out.push_str(",\"city_colors\":");
}

/// Live play: the current state as a chunk record holding one complete frame.
pub fn live_chunk(sim: &mut Simulator, frame: i32) -> io::Result<Vec<u8>> {
    sim.render_state = true;
    let mut chunk = ChunkBuilder::default();
    write_frame(sim, &mut chunk, frame);
    let produced = sim.take_produced_sides();
    chunk.header.push((frame, sim.fight_count, produced));
    chunk.complete = chunk.frames.len();
    let mut out = Vec::new();
    chunk.flush(&mut out)?;
    Ok(out)
}

/// `write_chunks` with each chunk's frames left for a second worker to finish
/// (`Split`): the chunk records hold the header, then the frames' parts and
/// territory states. The browser makes their outlines and deflates them there.
pub fn write_raw_chunks(sim: &mut Simulator, options: &RunOptions, labels: &LabelRenderer, output: &mut dyn Write) -> io::Result<u64> {
    write_chunks_as(sim, options, labels, output, Chunks::Raw, None)
}

/// `write_raw_chunks` with the territory kept elsewhere (`HostedTerritory`): the
/// chunks hold each frame's parts, and the territory worker's states
/// (`TerritoryHost`) are added where they are finished (`Split::add_states`).
pub fn write_hosted_chunks(sim: &mut Simulator, options: &RunOptions, labels: &LabelRenderer, output: &mut dyn Write, territory: Box<dyn crate::territory::RemoteTerritory>) -> io::Result<u64> {
    write_chunks_as(sim, options, labels, output, Chunks::Hosted, Some(territory))
}

/// Writes playback chunks. Frames simulated before a failure stay playable.
pub fn write_chunks(sim: &mut Simulator, options: &RunOptions, labels: &LabelRenderer, output: &mut dyn Write) -> io::Result<u64> {
    write_chunks_as(sim, options, labels, output, Chunks::Threads, None)
}

/// `write_chunks` on this thread alone, as WebAssembly writes them; for tests.
#[doc(hidden)]
pub fn write_chunks_in_turn(sim: &mut Simulator, options: &RunOptions, labels: &LabelRenderer, output: &mut dyn Write) -> io::Result<u64> {
    write_chunks_as(sim, options, labels, output, Chunks::InTurn, None)
}

#[derive(Clone, Copy, PartialEq)]
enum Chunks {
    /// The territory, outlines and compression on other threads, where there are threads.
    Threads,
    /// Everything on this thread.
    InTurn,
    /// Split chunks, for a second worker to finish.
    Raw,
    /// Split chunks without the territory, which is kept elsewhere.
    Hosted,
}

fn write_chunks_as(sim: &mut Simulator, options: &RunOptions, labels: &LabelRenderer, output: &mut dyn Write, mode: Chunks, remote: Option<Box<dyn crate::territory::RemoteTerritory>>) -> io::Result<u64> {
    sim.render_state = true;
    output.write_all(FRAME_MAGIC)?;
    let header = Writer::default().static_record(sim, labels);
    write_record(output, STATIC_RECORD, header.trim_end().as_bytes())?;
    let mut chunk = ChunkBuilder::default();
    let mut frames = 0u64;
    let options = RunOptions { render_state: true, ..*options };
    // WebAssembly has one thread and does everything in turn.
    #[cfg(not(target_arch = "wasm32"))]
    if mode == Chunks::Threads {
        return write_chunks_threaded(sim, &options, output, chunk);
    }
    let raw = mode == Chunks::Raw;
    let hosted = mode == Chunks::Hosted;
    chunk.raw = raw || hosted;
    if let Some(remote) = remote {
        // As `write_chunks_threaded`: a fresh territory here keeps what paying and
        // producing read.
        let sides = sim.replay.side_count();
        let mut fresh = Territory::new(sim.replay.map.width, sim.replay.map.height, sides, &sim.replay.units, &sim.replay.map.cities);
        fresh.cell_groups = sim.territory.cell_groups;
        let territory = std::mem::replace(&mut sim.territory, fresh);
        sim.territory.influence_units = territory.influence_units;
        sim.territory.city_colors = territory.city_colors;
        sim.remote = Some(remote);
    }
    // Split: the frames' parts and territory states, for a second worker to finish.
    {
        let mut start = raw.then(|| {
            let territory = &mut sim.territory;
            territory.record_changes = true;
            territory.reset = territory.regions.is_some();
            (territory.colors_sent, territory.score_sent) = (None, None);
            let mut start = vec![SPLIT_START];
            start.u32(territory.width as u32);
            start.u32(territory.height as u32);
            start.u8(sim.replay.side_count() as u8);
            put_centres(&mut start, &territory.centres);
            put_state(&mut start, &territory_state(territory, -1));
            // Labels are placed by the second worker when it sees every update: a
            // frame follows each tick.
            territory.defer_labels = options.sample_every == 1 && options.sample_from <= 1;
            start
        });
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            sim.run(&options, |sim, frame| -> io::Result<()> {
                if hosted {
                    let mut body = std::mem::take(&mut chunk.frames);
                    if chunk.header.is_empty() {
                        body.u8(SPLIT_VERSION);
                    }
                    let parts = frame_parts(sim, &mut chunk, frame);
                    body.u8(SPLIT_PARTS);
                    body.u32(parts.frame as u32);
                    body.u8(parts.key as u8);
                    put_bytes(&mut body, &parts.units);
                    put_bytes(&mut body, parts.core_head.as_bytes());
                    chunk.frames = body;
                } else if raw {
                    let mut body = std::mem::take(&mut chunk.frames);
                    if chunk.header.is_empty() {
                        body.u8(SPLIT_VERSION);
                        body.extend(start.take().unwrap_or_default());
                    }
                    let state = territory_state(&mut sim.territory, frame - 1);
                    let parts = frame_parts(sim, &mut chunk, frame);
                    body.u8(SPLIT_FRAME);
                    put_state(&mut body, &state);
                    body.u32(parts.frame as u32);
                    body.u8(parts.key as u8);
                    put_bytes(&mut body, &parts.units);
                    put_bytes(&mut body, parts.core_head.as_bytes());
                    chunk.frames = body;
                } else {
                    write_frame(sim, &mut chunk, frame);
                }
                let produced = sim.take_produced_sides();
                chunk.header.push((frame, sim.fight_count, produced));
                chunk.complete = chunk.frames.len();
                frames += 1;
                // The first frame goes out alone so playback can start at once.
                if frames == 1 || chunk.header.len() == CHUNK_FRAMES {
                    chunk.flush(output)?;
                }
                Ok(())
            })
        }));
        // The territory's last updates go out.
        sim.remote = None;
        chunk.flush(output)?;
        sim.territory.record_changes = false;
        sim.territory.defer_labels = false;
        match result {
            Ok(result) => result.map(|_| frames),
            Err(panic) => std::panic::resume_unwind(panic),
        }
    }
}

/// `write_chunks` with work on other threads: the territory (updated from the units'
/// cells; paying waits for it), each frame's outlines and territory parts, and the
/// compression of each chunk. The chunks are written here, in order.
#[cfg(not(target_arch = "wasm32"))]
fn write_chunks_threaded(sim: &mut Simulator, options: &RunOptions, output: &mut dyn Write, mut chunk: ChunkBuilder) -> io::Result<u64> {
    let mut frames = 0u64;
    std::thread::scope(|scope| {
        enum Work {
            Frame(FrameParts),
            Chunk(Vec<u8>),
        }
        let (width, height, sides) = (sim.territory.width, sim.territory.height, sim.replay.side_count());
        let cities = sim.replay.map.cities.clone();
        // The territory moves to its thread and comes back when the run ends. Here a
        // fresh one keeps what paying and producing read.
        let mut fresh = Territory::new(sim.replay.map.width, sim.replay.map.height, sides, &sim.replay.units, &cities);
        fresh.cell_groups = sim.territory.cell_groups;
        let mut territory = std::mem::replace(&mut sim.territory, fresh);
        sim.territory.influence_units = territory.influence_units.clone();
        sim.territory.city_colors = territory.city_colors.clone();
        territory.record_changes = true;
        territory.reset = territory.regions.is_some();
        // The first state carries everything.
        (territory.colors_sent, territory.score_sent) = (None, None);
        let initial = territory_state(&mut territory, -1);
        let centres = territory.centres.clone();
        // Labels are placed on the writer thread, which sees every update.
        territory.defer_labels = true;
        let (to_territory, territory_work) = std::sync::mpsc::sync_channel::<crate::territory::TerritoryWork>(256);
        let (to_payer, groups) = std::sync::mpsc::channel();
        // Unbounded: with frames sampled far apart, states wait here until the next
        // frame while paying waits on the territory thread.
        let (to_frames, territory_states) = std::sync::mpsc::channel::<TerritoryState>();
        let territory_thread = scope.spawn(move || {
            for work in territory_work {
                match work {
                    crate::territory::TerritoryWork::Update { tick, influence_units, cells } => {
                        territory.update_cells(influence_units, cells, &cities);
                        if to_frames.send(territory_state(&mut territory, tick)).is_err() {
                            break;
                        }
                    }
                    crate::territory::TerritoryWork::Groups { units } => {
                        let groups = territory.grid_groups_of(&units, &cities);
                        if to_payer.send((groups, territory.city_colors.clone())).is_err() {
                            break;
                        }
                    }
                }
            }
            territory.record_changes = false;
            territory.defer_labels = false;
            territory.changes = Vec::new();
            territory
        });
        sim.remote = Some(Box::new(crate::territory::ThreadTerritory { work: to_territory, groups }));
        let (to_worker, work) = std::sync::mpsc::sync_channel::<Work>(512);
        let (to_writer, done) = std::sync::mpsc::channel::<io::Result<Vec<u8>>>();
        let (to_compressor, chunks) = std::sync::mpsc::sync_channel::<(Vec<u8>, Vec<u8>)>(4);
        scope.spawn(move || {
            for (prefix, frames) in chunks {
                if to_writer.send(compress(prefix, &frames)).is_err() {
                    break;
                }
            }
        });
        let writer_thread = scope.spawn(move || {
            let mut finisher = Finisher::new(width, height, sides, initial, centres);
            for item in work {
                match item {
                    Work::Frame(parts) => {
                        // The frame after a tick shows that tick's territory.
                        while finisher.state.tick < parts.frame - 1 {
                            let Ok(next) = territory_states.recv() else { break };
                            finisher.advance(next);
                        }
                        finisher.frame(parts);
                    }
                    Work::Chunk(prefix) => {
                        if to_compressor.send((prefix, finisher.take_frames())).is_err() {
                            break;
                        }
                    }
                }
            }
            finisher.centres
        });
        let mut sent = 0usize;
        let mut written = 0usize;
        let write_ready = |output: &mut dyn Write, wait: bool, sent: usize, written: &mut usize| -> io::Result<()> {
            while *written < sent {
                let next = if wait { done.recv().ok() } else { done.try_recv().ok() };
                let Some(payload) = next else { break };
                write_record(output, CHUNK_RECORD, &payload?)?;
                output.flush()?;
                *written += 1;
            }
            Ok(())
        };
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            sim.run(&options, |sim, frame| -> io::Result<()> {
                let parts = frame_parts(sim, &mut chunk, frame);
                let produced = sim.take_produced_sides();
                chunk.header.push((frame, sim.fight_count, produced));
                to_worker.send(Work::Frame(parts)).map_err(io::Error::other)?;
                frames += 1;
                // The first frame goes out alone so playback can start at once.
                if frames == 1 || chunk.header.len() == CHUNK_FRAMES {
                    if let Some(prefix) = chunk.take_prefix() {
                        to_worker.send(Work::Chunk(prefix)).map_err(io::Error::other)?;
                        sent += 1;
                    }
                    write_ready(output, frames == 1, sent, &mut written)?;
                }
                Ok(())
            })
        }));
        // Closing the territory's work ends its thread once it has caught up.
        sim.remote = None;
        match territory_thread.join() {
            Ok(territory) => sim.territory = territory,
            Err(panic) => std::panic::resume_unwind(panic),
        }
        if let Some(prefix) = chunk.take_prefix() {
            to_worker.send(Work::Chunk(prefix)).map_err(io::Error::other)?;
            sent += 1;
        }
        drop(to_worker);
        write_ready(output, true, sent, &mut written)?;
        // The labels were placed on the writer thread.
        match writer_thread.join() {
            Ok(centres) => sim.territory.centres = centres,
            Err(panic) => std::panic::resume_unwind(panic),
        }
        match result {
            Ok(result) => result.map(|_| frames),
            Err(panic) => std::panic::resume_unwind(panic),
        }
    })
}
