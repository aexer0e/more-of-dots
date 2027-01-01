//! Native influence grid: x-major float32 sums, then stable side-order argmax.

use crate::contours;
use crate::geom::{trunc_i32, Vec2};
use crate::hill::{Score, NEUTRAL};
use crate::replay::Unit;
use std::sync::OnceLock;

const DOT_RADIUS: i32 = 12;
const CITY_RADIUS: i32 = 90;

fn kernel(radius: i32, power: i32, strength: f64) -> Vec<f32> {
    let size = (2 * radius + 1) as usize;
    let mut result = vec![0f32; size * size];
    for x in -radius..=radius {
        for y in -radius..=radius {
            let d2 = (x * x + y * y) as f64;
            result[(x + radius) as usize * size + (y + radius) as usize] = (strength / (1.0 + d2.powi(power))) as f32;
        }
    }
    result
}

fn dot_kernel() -> &'static [f32] {
    static K: OnceLock<Vec<f32>> = OnceLock::new();
    K.get_or_init(|| kernel(DOT_RADIUS, 3, 5.0))
}

fn city_kernel() -> &'static [f32] {
    static K: OnceLock<Vec<f32>> = OnceLock::new();
    K.get_or_init(|| kernel(CITY_RADIUS, 2, 1.0))
}

pub type Polygons = Vec<Vec<Vec2>>;

/// The territory's groups of units and cities (`Territory::grid_groups`).
pub type Groups = (Vec<Vec<Vec<usize>>>, Vec<Vec<Vec<i32>>>);

/// Work for a territory kept on another thread (see `Simulator::remote`).
pub enum TerritoryWork {
    /// A tick's update, from the units' cells (`unit_cells`).
    Update { tick: i32, influence_units: Vec<bool>, cells: Vec<(usize, Cell)> },
    /// The groups for paying, from the influencing units' ids, sides and positions.
    Groups { units: Vec<(usize, usize, Vec2)> },
}

/// A territory kept on another thread: updates go to it, and paying waits for its
/// groups and city colors.
/// A territory kept elsewhere: updates go to it, and paying asks it for groups.
pub trait RemoteTerritory {
    fn update(&mut self, work: TerritoryWork);
    /// The groups of these units, and the city colors.
    fn groups(&mut self, units: Vec<(usize, usize, Vec2)>) -> (Groups, Vec<usize>);
}

/// The territory on another thread.
pub struct ThreadTerritory {
    pub work: std::sync::mpsc::SyncSender<TerritoryWork>,
    pub groups: std::sync::mpsc::Receiver<(Groups, Vec<usize>)>,
}

impl RemoteTerritory for ThreadTerritory {
    fn update(&mut self, work: TerritoryWork) {
        // A closed channel means the writer stopped; the run ends at its next frame.
        let _ = self.work.send(work);
    }

    fn groups(&mut self, units: Vec<(usize, usize, Vec2)>) -> (Groups, Vec<usize>) {
        let _ = self.work.send(TerritoryWork::Groups { units });
        self.groups.recv().expect("the territory thread answers")
    }
}

/// An influencing unit's side and grid cell.
pub type Cell = (usize, i32, i32);

/// Each unit's side and grid cell when it influences the territory (`influence_units`,
/// and not at sea), by unit id.
pub fn unit_cells(influence_units: &[bool], units: &[Unit], cells: &mut Vec<(usize, Cell)>) {
    cells.clear();
    cells.extend(units.iter().filter(|unit| influence_units.get(unit.id).copied().unwrap_or(false) && !unit.ship).map(|unit| (unit.id, cell_of(unit))));
}

/// `unit_cells` when the influencing units are `living`, in id order: only they are visited.
pub fn living_cells(living: &[usize], units: &[Unit], cells: &mut Vec<(usize, Cell)>) {
    cells.clear();
    cells.extend(living.iter().map(|&id| &units[id]).filter(|unit| !unit.ship).map(|unit| (unit.id, cell_of(unit))));
}

fn cell_of(unit: &Unit) -> Cell {
    (unit.owner, trunc_i32(unit.position.x / 10.0), trunc_i32(unit.position.y / 10.0))
}

pub struct Territory {
    /// Each side's polygons within each of its polygons, for the outlines of the
    /// version given (`prepare_groups`).
    nesting: Vec<(Option<u64>, Vec<contours::Indexed>, Vec<Vec<usize>>)>,
    /// How supply groups are found (`grid_groups_of`): from the side's grid cells
    /// (`true`), or from its outlines (`false`).
    pub cell_groups: bool,
    pub width: usize,
    pub height: usize,
    side_count: usize,
    /// The points of the match's objectives (King of the Mountain).
    pub score: Score,
    /// The grid, x-major. Replaced only when it changes; `version` counts replacements.
    pub regions: Option<Vec<u8>>,
    pub version: u64,
    pub city_colors: Vec<usize>,
    /// Units that influenced the latest update, by unit id.
    pub influence_units: Vec<bool>,
    /// The influence sums per side; when a city starts neutral, one more for neutral
    /// cities, after the sides (`layer`).
    influence: Vec<Vec<f32>>,
    /// Each side's sum of its cities' terms alone, in city order: a cell no unit of
    /// the side reaches has exactly this sum.
    city_only: Vec<Vec<f32>>,
    /// The cells of the runs the side's units reach (scratch for `sum_runs`).
    reached: Spans,
    by_side: Vec<Vec<(i32, i32)>>,
    side_spans: Vec<Spans>,
    /// Each side's outline and the side version it was extracted for.
    contours: Vec<Polygons>,
    contour_versions: Vec<u64>,
    /// Counts changes to each side's cells: a side's outline and label depend only on them.
    pub side_versions: Vec<u64>,
    /// When set, every cell change is kept in `changes` (cell, old side, new side) until
    /// taken, and `reset` notes a grid made afresh: an outline writer on another
    /// thread follows the grid from them.
    pub record_changes: bool,
    pub changes: Vec<(u32, u8, u8)>,
    pub reset: bool,
    /// When set, labels are not placed here: `placed` gathers the sides whose labels
    /// were due, for an outline writer that follows the grid to place them
    /// (`place_centres`) at the same updates. `centres` then stays as it was.
    pub defer_labels: bool,
    pub placed: Vec<bool>,
    /// The city colors an outline writer was last given (`output::territory_state`).
    pub colors_sent: Option<Vec<usize>>,
    /// The frame the objectives an outline writer was last given changed at.
    pub score_sent: Option<u32>,
    /// Each side's cells per column and per row, for the box around them.
    column_counts: Vec<Vec<u32>>,
    row_counts: Vec<Vec<u32>>,
    /// Each side's outline segments per column pair (`contours::column_segments`),
    /// and whether a cell beside the pair changed since they were made.
    segments: Vec<Vec<Vec<contours::Segment>>>,
    segments_stale: Vec<Vec<bool>>,
    // What the influence sums were made from.
    /// The influencing units' cells, by unit id in order (`unit_cells`).
    cells: Vec<(usize, Cell)>,
    next_cells: Vec<(usize, Cell)>,
    computed_city_colors: Vec<usize>,
    spans: Spans,
    /// Where each side's name and stats are drawn, in grid cells (see `update_centres`).
    pub centres: Vec<Option<(usize, usize)>>,
    centres_dirty: Vec<bool>,
    updates: u64,
    centre_scratch: CentreScratch,
    // Each cell's highest influence and its side, for a run of cells (`sum_runs`).
    owner_best: Vec<f32>,
    owner_sides: Vec<u8>,
}

/// Buffers reused by update_centres.
#[derive(Default)]
pub struct CentreScratch {
    runs: Vec<(u32, u32, u32)>,
    parent: Vec<u32>,
    sizes: Vec<usize>,
    distance: Vec<u32>,
}

fn find(parent: &mut [u32], mut i: u32) -> u32 {
    while parent[i as usize] != i {
        let next = parent[parent[i as usize] as usize];
        parent[i as usize] = next;
        i = next;
    }
    i
}

/// Joins two pieces; the root is the run that comes first, so a piece's root is its first run.
fn union(parent: &mut [u32], a: u32, b: u32) {
    let (ra, rb) = (find(parent, a), find(parent, b));
    if ra != rb {
        let (low, high) = (ra.min(rb), ra.max(rb));
        parent[high as usize] = low;
    }
}

/// Labels are placed every this many updates (a second), for the sides whose
/// territory changed since. The game places them as its territory changes; placing
/// them less often keeps large free-for-alls fast, and a label then moves at most
/// this many frames after the game's does.
const CENTRE_EVERY: u64 = 30;

/// A side keeps its label cell while that cell is at least 5/6 as deep as the
/// side's deepest cell, so labels do not jump with every small border change.
const CENTRE_KEEP: (u32, u32) = (5, 6);

impl Territory {
    pub fn new(map_width: usize, map_height: usize, side_count: usize, units: &[Unit], cities: &[Vec2]) -> Territory {
        let city_colors = cities
            .iter()
            .map(|city| {
                let mut best = &units[0];
                for unit in &units[1..] {
                    if (unit.position - *city).length_squared() < (best.position - *city).length_squared() {
                        best = unit;
                    }
                }
                best.owner
            })
            .collect();
        Territory::with_city_colors(map_width, map_height, side_count, city_colors)
    }

    /// `new` with the city colors given.
    pub fn with_city_colors(map_width: usize, map_height: usize, side_count: usize, city_colors: Vec<usize>) -> Territory {
        let (width, height) = (map_width / 10, map_height / 10);
        let layers = side_count + city_colors.contains(&NEUTRAL) as usize;
        Territory {
            width,
            height,
            side_count,
            score: Score::default(),
            regions: None,
            version: 0,
            city_colors,
            influence_units: Vec::new(),
            influence: vec![vec![0f32; width * height]; layers],
            city_only: vec![vec![0f32; width * height]; layers],
            reached: Spans::default(),
            by_side: Vec::new(),
            side_spans: Vec::new(),
            contours: vec![Vec::new(); side_count],
            contour_versions: vec![u64::MAX; side_count],
            side_versions: vec![0; side_count],
            record_changes: false,
            changes: Vec::new(),
            reset: false,
            defer_labels: false,
            placed: Vec::new(),
            colors_sent: None,
            score_sent: None,
            column_counts: vec![vec![0; width]; side_count],
            segments: vec![vec![Vec::new(); width + 1]; side_count],
            segments_stale: vec![vec![true; width + 1]; side_count],
            row_counts: vec![vec![0; height]; side_count],
            cells: Vec::new(),
            next_cells: Vec::new(),
            computed_city_colors: Vec::new(),
            spans: Spans::default(),
            centres: vec![None; side_count],
            centres_dirty: vec![true; side_count],
            updates: 0,
            centre_scratch: CentreScratch::default(),
            owner_best: Vec::new(),
            owner_sides: Vec::new(),
            nesting: vec![(None, Vec::new(), Vec::new()); side_count],
            cell_groups: false,
        }
    }

    /// Which influence sum a color adds to.
    fn layer(&self, color: usize) -> usize {
        if color == NEUTRAL { self.side_count } else { color }
    }

    pub fn update(&mut self, influence_units: Vec<bool>, units: &[Unit], cities: &[Vec2]) {
        let mut cells = std::mem::take(&mut self.next_cells);
        unit_cells(&influence_units, units, &mut cells);
        self.update_cells(influence_units, cells, cities);
    }

    /// A buffer for the next update's cells, to fill and pass to `update_cells`.
    pub fn take_spare_cells(&mut self) -> Vec<(usize, Cell)> {
        std::mem::take(&mut self.next_cells)
    }

    /// `update` from the units' cells (`unit_cells`), as another thread can do it.
    pub fn update_cells(&mut self, influence_units: Vec<bool>, cells: Vec<(usize, Cell)>, cities: &[Vec2]) {
        self.spread(influence_units, cells, cities);
        self.score.advance(&self.city_colors);
    }

    fn spread(&mut self, influence_units: Vec<bool>, cells: Vec<(usize, Cell)>, cities: &[Vec2]) {
        self.influence_units = influence_units;
        let (w, h) = (self.width, self.height);
        // Repeating an update with the same inputs (the influencing units' sides and
        // cells in order, and the city colors) leaves everything as it is.
        if self.regions.is_some() && self.city_colors == self.computed_city_colors && cells.iter().map(|c| c.1).eq(self.cells.iter().map(|c| c.1)) {
            self.next_cells = cells;
            return;
        }
        if self.regions.is_none() {
            self.full_update(&cells, cities);
        } else {
            // Each cell is its own float32 sum of units in order, then cities in order.
            // A cell no changed unit or city reaches keeps its sum, so only reached
            // cells are summed again, in the same order, which gives the same values.
            // The cells to sum again, for all sides together (`spans`) and for each
            // side (`side_spans`): a side's sums change only where its own units or
            // cities changed.
            let (spans, side_spans) = (&mut self.spans, &mut self.side_spans);
            spans.begin(w);
            side_spans.resize_with(self.influence.len(), Spans::default);
            for side_span in side_spans.iter_mut() {
                side_span.begin(w);
            }
            // Each unit's cell before and now, by id in order.
            let (mut a, mut b) = (0, 0);
            while a < self.cells.len() || b < cells.len() {
                let (old, new) = match (self.cells.get(a), cells.get(b)) {
                    (Some(&(before, old)), Some(&(now, new))) if before == now => {
                        (a, b) = (a + 1, b + 1);
                        (Some(old), Some(new))
                    }
                    (Some(&(before, old)), Some(&(now, _))) if before < now => {
                        a += 1;
                        (Some(old), None)
                    }
                    (Some(&(_, old)), None) => {
                        a += 1;
                        (Some(old), None)
                    }
                    (_, Some(&(_, new))) => {
                        b += 1;
                        (None, Some(new))
                    }
                    (None, None) => unreachable!(),
                };
                if old != new {
                    for (side, cx, cy) in [old, new].into_iter().flatten() {
                        spans.add(w, h, cx, cy, DOT_RADIUS);
                        side_spans[side].add(w, h, cx, cy, DOT_RADIUS);
                    }
                }
            }
            let mut recolored = Vec::new();
            for (city, (&color, &before)) in self.city_colors.iter().zip(&self.computed_city_colors).enumerate() {
                if color != before {
                    let (cx, cy) = (trunc_i32(cities[city].x / 10.0), trunc_i32(cities[city].y / 10.0));
                    spans.add(w, h, cx, cy, CITY_RADIUS);
                    for side in [before, color] {
                        let layer = if side == NEUTRAL { self.side_count } else { side };
                        if layer < side_spans.len() {
                            side_spans[layer].add(w, h, cx, cy, CITY_RADIUS);
                        }
                    }
                    recolored.push((city, before, color));
                }
            }
            spans.finish();
            for side_span in side_spans.iter_mut() {
                side_span.finish();
            }
            if !recolored.is_empty() {
                self.recolor(&recolored, cities);
            }
            if !self.spans.runs.is_empty() {
                self.sum_runs(&cells, cities);
            }
            self.computed_city_colors.clone_from(&self.city_colors);
        }
        self.next_cells = std::mem::replace(&mut self.cells, cells);
        self.updates += 1;
        if self.updates % CENTRE_EVERY == 0 && self.centres_dirty.contains(&true) {
            self.place_labels();
        }
        for i in 0..self.city_colors.len() {
            self.city_colors[i] = self.owner_at(cities[i]);
        }
    }

    /// The whole grid, from every unit and city.
    fn full_update(&mut self, cells: &[(usize, Cell)], cities: &[Vec2]) {
        let (w, h) = (self.width, self.height);
        let layers: Vec<usize> = self.city_colors.iter().map(|&color| self.layer(color)).collect();
        for side in 0..self.influence.len() {
            let grid = &mut self.city_only[side];
            grid.fill(0.0);
            for (city, &color) in layers.iter().enumerate() {
                if color == side {
                    add(grid, w, h, trunc_i32(cities[city].x / 10.0), trunc_i32(cities[city].y / 10.0), city_kernel(), CITY_RADIUS);
                }
            }
        }
        for side in 0..self.influence.len() {
            let grid = &mut self.influence[side];
            grid.fill(0.0);
            for &(_, (owner, cx, cy)) in cells {
                if owner == side {
                    add(grid, w, h, cx, cy, dot_kernel(), DOT_RADIUS);
                }
            }
            for (city, &color) in layers.iter().enumerate() {
                if color == side {
                    add(grid, w, h, trunc_i32(cities[city].x / 10.0), trunc_i32(cities[city].y / 10.0), city_kernel(), CITY_RADIUS);
                }
            }
        }
        let next: Vec<u8> = (0..w * h).map(|i| owner_of(&self.influence, self.side_count, i)).collect();
        for counts in self.column_counts.iter_mut().chain(self.row_counts.iter_mut()) {
            counts.fill(0);
        }
        for stale in self.segments_stale.iter_mut() {
            stale.fill(true);
        }
        if self.record_changes {
            self.reset = true;
            self.changes.clear();
        }
        for (i, &owner) in next.iter().enumerate() {
            if (owner as usize) < self.side_count {
                self.column_counts[owner as usize][i / h] += 1;
                self.row_counts[owner as usize][i % h] += 1;
            }
        }
        self.computed_city_colors = self.city_colors.clone();
        self.regions = Some(next);
        self.version += 1;
        self.centres_dirty.fill(true);
        self.side_versions.fill(self.version);
        self.place_labels();
    }

    /// The city sums of the sides that lost or gained a city, again inside the
    /// windows of the cities that changed color.
    fn recolor(&mut self, recolored: &[(usize, usize, usize)], cities: &[Vec2]) {
        let (w, h) = (self.width, self.height);
        let mut windows = Spans::default();
        windows.begin(w);
        for &(city, _, _) in recolored {
            windows.add(w, h, trunc_i32(cities[city].x / 10.0), trunc_i32(cities[city].y / 10.0), CITY_RADIUS);
        }
        windows.finish();
        let (low, high) = (windows.low as i32, windows.high as i32);
        let mut sides: Vec<usize> = recolored.iter().flat_map(|&(_, a, b)| [self.layer(a), self.layer(b)]).filter(|&side| side < self.influence.len()).collect();
        let layers: Vec<usize> = self.city_colors.iter().map(|&color| self.layer(color)).collect();
        sides.sort_unstable();
        sides.dedup();
        for side in sides {
            let grid = &mut self.city_only[side];
            for &(x, top, length) in &windows.runs {
                grid[x as usize * h + top as usize..][..length as usize].fill(0.0);
            }
            for (city, &color) in layers.iter().enumerate() {
                if color == side {
                    let (cx, cy) = (trunc_i32(cities[city].x / 10.0), trunc_i32(cities[city].y / 10.0));
                    if cx + CITY_RADIUS >= low && cx - CITY_RADIUS <= high {
                        windows.add_kernel(grid, h, cx, cy, city_kernel(), CITY_RADIUS);
                    }
                }
            }
        }
    }

    /// Sums the cells of `spans.runs` again and takes their owners.
    fn sum_runs(&mut self, cells: &[(usize, Cell)], cities: &[Vec2]) {
        let h = self.height;
        let layers: Vec<usize> = self.city_colors.iter().map(|&color| self.layer(color)).collect();
        // Each side's units, in id order.
        let by_side = &mut self.by_side;
        by_side.resize_with(self.influence.len(), Vec::new);
        by_side.iter_mut().for_each(Vec::clear);
        for &(_, (owner, cx, cy)) in cells {
            by_side[owner].push((cx, cy));
        }
        for side in 0..self.influence.len() {
            let spans = &self.side_spans[side];
            if spans.runs.is_empty() {
                continue;
            }
            let (low, high) = (spans.low as i32, spans.high as i32);
            let grid = &mut self.influence[side];
            for &(x, top, length) in &spans.runs {
                grid[x as usize * h + top as usize..][..length as usize].fill(0.0);
            }
            for &(cx, cy) in &by_side[side] {
                if cx + DOT_RADIUS >= low && cx - DOT_RADIUS <= high {
                    spans.add_kernel(grid, h, cx, cy, dot_kernel(), DOT_RADIUS);
                }
            }
            // A cell no unit of the side reaches sums its cities from zero: that is the
            // cached city sum. The others add the cities after their units.
            let reached = &mut self.reached;
            reached.begin(self.width);
            let city_only = &self.city_only[side];
            for &(x, top, length) in &spans.runs {
                let start = x as usize * h + top as usize;
                let mut y = 0usize;
                let length = length as usize;
                while y < length {
                    if grid[start + y] == 0.0 {
                        grid[start + y] = city_only[start + y];
                        y += 1;
                        continue;
                    }
                    let first = y;
                    while y < length && grid[start + y] != 0.0 {
                        y += 1;
                    }
                    reached.push_run(x as usize, top as usize + first, y - first);
                }
            }
            if reached.runs.is_empty() {
                continue;
            }
            let (low, high) = (reached.low as i32, reached.high as i32);
            for (city, &color) in layers.iter().enumerate() {
                if color == side {
                    let (cx, cy) = (trunc_i32(cities[city].x / 10.0), trunc_i32(cities[city].y / 10.0));
                    if cx + CITY_RADIUS >= low && cx - CITY_RADIUS <= high {
                        reached.add_kernel(grid, h, cx, cy, city_kernel(), CITY_RADIUS);
                    }
                }
            }
        }
        let spans = &self.spans;
        let regions = self.regions.as_mut().unwrap();
        let mut changed = false;
        let (best, owners) = (&mut self.owner_best, &mut self.owner_sides);
        // With a neutral city, a cell may belong to no side, and stays so like any other.
        let neutral = self.influence.len() > self.side_count;
        for &(x, top, length) in &spans.runs {
            let start = x as usize * h + top as usize;
            let end = start + length as usize;
            // `owner_of` for the whole run, a side at a time: the same comparisons
            // in the same side order.
            best.clear();
            owners.clear();
            if neutral {
                best.extend_from_slice(&self.influence[self.side_count][start..end]);
                owners.resize(length as usize, NEUTRAL as u8);
                for (side, grid) in self.influence[..self.side_count].iter().enumerate() {
                    for ((value, best), owner) in grid[start..end].iter().zip(best.iter_mut()).zip(owners.iter_mut()) {
                        if *value >= *best && *value > 0.0 {
                            *best = *value;
                            *owner = side as u8;
                        }
                    }
                }
            } else {
                best.extend_from_slice(&self.influence[0][start..end]);
                owners.resize(length as usize, 0);
            }
            for (side, grid) in self.influence.iter().enumerate().skip(if neutral { usize::MAX } else { 1 }) {
                for ((value, best), owner) in grid[start..end].iter().zip(best.iter_mut()).zip(owners.iter_mut()) {
                    if *value >= *best {
                        *best = *value;
                        *owner = side as u8;
                    }
                }
            }
            for i in start..end {
                let (k, old) = (i - start, regions[i]);
                let new = if (neutral || old != u8::MAX) && owners[k] != old && best[k] < 1e-5f32 { old } else { owners[k] };
                if old != new {
                    regions[i] = new;
                    changed = true;
                    if self.record_changes {
                        self.changes.push((i as u32, old, new));
                    }
                    let (cx, cy) = (x as usize, i - start + top as usize);
                    if (old as usize) < self.side_count {
                        self.column_counts[old as usize][cx] -= 1;
                        self.row_counts[old as usize][cy] -= 1;
                        self.segments_stale[old as usize][cx] = true;
                        self.segments_stale[old as usize][cx + 1] = true;
                    }
                    if (new as usize) < self.side_count {
                        self.column_counts[new as usize][cx] += 1;
                        self.row_counts[new as usize][cy] += 1;
                        self.segments_stale[new as usize][cx] = true;
                        self.segments_stale[new as usize][cx + 1] = true;
                    }
                    // A side's label and outline depend only on its own cells, so only the
                    // sides that gained or lost cells are placed and extracted again.
                    for side in [old as usize, new as usize] {
                        if side < self.side_count {
                            self.centres_dirty[side] = true;
                            // Once per update: the version only needs to differ.
                            self.side_versions[side] = self.version + 1;
                        }
                    }
                }
            }
        }
        if changed {
            self.version += 1;
        }
    }

    /// The game's label positions (its territory_centres), checked against the 1.5.1
    /// core: in each side's largest 4-connected piece of territory, the cell farthest
    /// from the piece's edge or the map edge by a two-pass 3-4 chamfer distance, the
    /// first such cell in x-major order (the first piece in that order wins a tie in
    /// size). The previous cell stays while it is in that piece and still deep
    /// enough (CENTRE_KEEP). Each side is worked out inside the box around its cells:
    /// everything outside is another side's or off the map, which counts the same.
    fn place_labels(&mut self) {
        let changed = std::mem::replace(&mut self.centres_dirty, vec![false; self.side_count]);
        if self.defer_labels {
            self.placed.resize(self.side_count, false);
            for (placed, changed) in self.placed.iter_mut().zip(changed) {
                *placed |= changed;
            }
        } else {
            self.update_centres(&changed);
        }
    }

    fn update_centres(&mut self, changed: &[bool]) {
        let Some(regions) = self.regions.as_ref() else { return };
        let grid = LabelGrid { regions, height: self.height, column_counts: &self.column_counts, row_counts: &self.row_counts };
        place_centres(&grid, changed, &mut self.centres, &mut self.centre_scratch);
    }

    /// Label positions in world pixels: the middle of each side's label cell.
    pub fn centre_points(&self) -> Vec<Option<Vec2>> {
        self.centres.iter().map(|c| c.map(|(x, y)| Vec2::new(x as f64 * 10.0 + 5.0, y as f64 * 10.0 + 5.0))).collect()
    }

    pub fn owner_at(&self, point: Vec2) -> usize {
        let x = trunc_i32(point.x / 10.0).clamp(0, self.width as i32 - 1) as usize;
        let y = trunc_i32(point.y / 10.0).clamp(0, self.height as i32 - 1) as usize;
        self.regions.as_ref().unwrap()[x * self.height + y] as usize
    }

    /// The same polygons are returned until the grid changes.
    /// Only the sides whose cells changed are extracted again.
    pub fn contours(&mut self) -> &Vec<Polygons> {
        let regions = self.regions.as_ref().expect("contours need a territory update");
        let (width, height) = (self.width, self.height);
        let refresh = |(side, (((polygons, segments), stale), version)): (usize, (((&mut Polygons, &mut Vec<Vec<contours::Segment>>), &mut Vec<bool>), &mut u64)), columns: &[u32], target: u64| {
            if *version == target {
                return;
            }
            *polygons = match columns.iter().position(|&c| c > 0) {
                Some(x0) => {
                    let x1 = columns.iter().rposition(|&c| c > 0).unwrap();
                    // Only the column pairs beside the side's cells hold segments.
                    let last = (x1 + 1).min(width);
                    for x in x0..=last {
                        if stale[x] {
                            contours::column_segments(regions, side as u8, width, height, x, &mut segments[x]);
                            stale[x] = false;
                        }
                    }
                    contours::assemble(&segments[x0..=last], side as u8, width, height)
                }
                None => Vec::new(),
            };
            *version = target;
        };
        let (counts, versions) = (&self.column_counts, &self.side_versions);
        let sides = self.contours.iter_mut().zip(self.segments.iter_mut()).zip(self.segments_stale.iter_mut()).zip(self.contour_versions.iter_mut()).enumerate();
        // Each side's outline is its own; several are made at once where there are threads.
        #[cfg(not(target_arch = "wasm32"))]
        {
            use rayon::prelude::*;
            let sides: Vec<_> = sides.filter(|(side, (_, version))| **version != versions[*side]).collect();
            if sides.len() > 1 {
                sides.into_par_iter().for_each(|item| {
                    let side = item.0;
                    refresh(item, &counts[side], versions[side]);
                });
            } else {
                for item in sides {
                    let side = item.0;
                    refresh(item, &counts[side], versions[side]);
                }
            }
        }
        #[cfg(target_arch = "wasm32")]
        for item in sides {
            let side = item.0;
            refresh(item, &counts[side], versions[side]);
        }
        &self.contours
    }

    pub fn grid_groups(&mut self, units: &[Unit], cities: &[Vec2]) -> (Vec<Vec<Vec<usize>>>, Vec<Vec<Vec<i32>>>) {
        let members: Vec<(usize, usize, Vec2)> = units.iter().map(|u| (u.id, u.owner, u.position)).collect();
        self.grid_groups_of(&members, cities)
    }

    /// `grid_groups` from each unit's id, side and position, in id order.
    /// Makes what finding groups needs from the grid alone: the outlines, and which
    /// of each side's polygons lie within which.
    pub fn prepare_groups(&mut self) {
        self.contours();
        for side in 0..self.side_count {
            let version = Some(self.contour_versions[side]);
            if self.nesting[side].0 == version {
                continue;
            }
            let contours = &self.contours[side];
            let polygons: Vec<contours::Indexed> = contours.iter().map(|polygon| contours::Indexed::new(polygon)).collect();
            let nesting = polygons.iter().zip(contours).map(|(index, polygon)| (0..polygons.len()).filter(|&o| index.inside(polygon, contours[o][0])).collect()).collect();
            self.nesting[side] = (version, polygons, nesting);
        }
    }

    pub fn grid_groups_of(&mut self, units: &[(usize, usize, Vec2)], cities: &[Vec2]) -> (Vec<Vec<Vec<usize>>>, Vec<Vec<Vec<i32>>>) {
        if self.cell_groups {
            return self.cell_groups_of(units, cities);
        }
        let side_count = self.side_count;
        self.prepare_groups();
        let (contours, city_colors, influence_units, nesting) = (&self.contours, &self.city_colors, &self.influence_units, &self.nesting);
        // Each side's influencing units, in id order.
        let mut members: Vec<Vec<(usize, Vec2)>> = vec![Vec::new(); side_count];
        for &(id, owner, position) in units {
            if influence_units.get(id).copied().unwrap_or(false) && owner < side_count {
                members[owner].push((id, position));
            }
        }
        let group = |side: usize| -> (Vec<Vec<usize>>, Vec<Vec<i32>>) {
            let (_, polygons, nesting) = &nesting[side];
            let shapes = &contours[side];
            let (mut dots, mut city_groups) = (Vec::new(), Vec::new());
            for ((polygon, shape), children) in polygons.iter().zip(shapes).zip(nesting) {
                let in_group = |p: Vec2| polygon.inside(shape, p) && !children.iter().any(|&c| polygons[c].inside(&shapes[c], p));
                dots.push(members[side].iter().filter(|(_, p)| in_group(*p)).map(|&(id, _)| id).collect());
                city_groups.push((0..city_colors.len()).filter(|&city| city_colors[city] == side && in_group(cities[city])).map(|city| city as i32).collect());
            }
            (dots, city_groups)
        };
        #[cfg(not(target_arch = "wasm32"))]
        let groups: Vec<_> = {
            use rayon::prelude::*;
            (0..side_count).into_par_iter().map(group).collect()
        };
        #[cfg(target_arch = "wasm32")]
        let groups: Vec<_> = (0..side_count).map(group).collect();
        let (dots, city_groups): (Vec<_>, Vec<_>) = groups.into_iter().unzip();
        (dots, city_groups)
    }

    /// The groups as the game finds them since 1.5.1.2 (14 December 2026):
    /// each side's pieces of 4-connected grid cells, in the order of their first cell
    /// (x-major), and a unit or city in the piece that holds its cell. A unit or city
    /// on another side's cell is in no group. Before, the game took the side's
    /// outlines, cut out the outlines within them, and tested points against them:
    /// holes in the territory were groups of their own, and a point in a corner the
    /// outline cuts off a cell fell outside its piece.
    fn cell_groups_of(&self, units: &[(usize, usize, Vec2)], cities: &[Vec2]) -> (Vec<Vec<Vec<usize>>>, Vec<Vec<Vec<i32>>>) {
        let side_count = self.side_count;
        let mut dots: Vec<Vec<Vec<usize>>> = vec![Vec::new(); side_count];
        let mut city_groups: Vec<Vec<Vec<i32>>> = vec![Vec::new(); side_count];
        let Some(regions) = self.regions.as_ref() else {
            return (dots, city_groups);
        };
        let (width, height) = (self.width, self.height);
        // Each cell's piece, numbered per side in the order pieces are first met.
        let mut piece = vec![u32::MAX; width * height];
        let mut stack = Vec::new();
        for start in 0..width * height {
            if piece[start] != u32::MAX {
                continue;
            }
            let side = regions[start] as usize;
            if side >= side_count {
                continue;
            }
            let number = dots[side].len() as u32;
            dots[side].push(Vec::new());
            city_groups[side].push(Vec::new());
            piece[start] = number;
            stack.push(start);
            while let Some(cell) = stack.pop() {
                let (x, y) = (cell / height, cell % height);
                let mut visit = |next: usize| {
                    if piece[next] == u32::MAX && regions[next] as usize == side {
                        piece[next] = number;
                        stack.push(next);
                    }
                };
                if x > 0 {
                    visit(cell - height);
                }
                if x + 1 < width {
                    visit(cell + height);
                }
                if y > 0 {
                    visit(cell - 1);
                }
                if y + 1 < height {
                    visit(cell + 1);
                }
            }
        }
        let cell_at = |p: Vec2| -> usize {
            let x = (trunc_i32(p.x / 10.0).max(0) as usize).min(width - 1);
            let y = (trunc_i32(p.y / 10.0).max(0) as usize).min(height - 1);
            x * height + y
        };
        for &(id, owner, position) in units {
            if !self.influence_units.get(id).copied().unwrap_or(false) || owner >= side_count {
                continue;
            }
            let cell = cell_at(position);
            if regions[cell] as usize == owner {
                dots[owner][piece[cell] as usize].push(id);
            }
        }
        for (city, &side) in self.city_colors.iter().enumerate() {
            let cell = cell_at(cities[city]);
            if side < side_count && regions[cell] as usize == side {
                city_groups[side][piece[cell] as usize].push(city as i32);
            }
        }
        (dots, city_groups)
    }
}

/// The stable side-order argmax, for the first update; later ones (`sum_runs`) keep a
/// cell's old owner while every influence is below 1e-5. With a neutral city (a sum
/// after the sides'), a cell where it is the strongest, or that nothing reaches, is
/// `NEUTRAL`; a side wins a tie.
fn owner_of(influence: &[Vec<f32>], sides: usize, i: usize) -> u8 {
    if influence.len() > sides {
        let (mut max, mut owner) = (influence[sides][i], NEUTRAL as u8);
        for (side, grid) in influence[..sides].iter().enumerate() {
            if grid[i] >= max && grid[i] > 0.0 {
                (max, owner) = (grid[i], side as u8);
            }
        }
        return owner;
    }
    let mut max = influence[0][i];
    let mut owner = 0u8;
    for (side, grid) in influence.iter().enumerate().skip(1) {
        if grid[i] >= max {
            max = grid[i];
            owner = side as u8;
        }
    }
    owner
}

/// The kernel window around a cell, clipped to the grid: columns, then the first row and row count.
fn window(width: usize, height: usize, cx: i32, cy: i32, radius: i32) -> Option<(std::ops::RangeInclusive<i32>, i32, usize)> {
    let top = (cy - radius).max(0);
    let length = (height as i32 - 1).min(cy + radius) - top + 1;
    (length > 0).then(|| ((cx - radius).max(0)..=(width as i32 - 1).min(cx + radius), top, length as usize))
}

fn add(influence: &mut [f32], width: usize, height: usize, center_x: i32, center_y: i32, kernel: &[f32], radius: i32) {
    let size = (2 * radius + 1) as usize;
    let Some((columns, top, length)) = window(width, height, center_x, center_y, radius) else { return };
    for x in columns {
        let target = &mut influence[x as usize * height + top as usize..][..length];
        let source = &kernel[(x - center_x + radius) as usize * size + (top - center_y + radius) as usize..][..length];
        for (t, s) in target.iter_mut().zip(source) {
            *t += *s;
        }
    }
}

/// The cells to sum again: per column, the union of the kernel windows of the units
/// and cities that changed, as runs of rows.
#[derive(Default)]
struct Spans {
    /// Per column, the windows' row ranges (inclusive) added this update.
    columns: Vec<Vec<(i32, i32)>>,
    touched: Vec<usize>,
    /// (x, first row, row count), by column then row.
    runs: Vec<(u32, u32, u32)>,
    /// Per column, its runs in `runs` (start, end).
    column_runs: Vec<(u32, u32)>,
    /// The first and last column with runs.
    low: usize,
    high: usize,
}

impl Spans {
    fn begin(&mut self, width: usize) {
        if self.columns.len() != width {
            self.columns = vec![Vec::new(); width];
            self.column_runs = vec![(0, 0); width];
        }
        for &x in &self.touched {
            self.columns[x].clear();
            self.column_runs[x] = (0, 0);
        }
        self.touched.clear();
        self.runs.clear();
    }

    /// Adds a run directly; runs must come by column, then by row.
    fn push_run(&mut self, x: usize, top: usize, length: usize) {
        if self.touched.last() != Some(&x) {
            if self.touched.is_empty() {
                self.low = x;
            }
            self.touched.push(x);
            self.column_runs[x].0 = self.runs.len() as u32;
        }
        self.runs.push((x as u32, top as u32, length as u32));
        self.column_runs[x].1 = self.runs.len() as u32;
        self.high = x;
    }

    fn add(&mut self, width: usize, height: usize, cx: i32, cy: i32, radius: i32) {
        let Some((columns, top, length)) = window(width, height, cx, cy, radius) else { return };
        for x in columns {
            let column = &mut self.columns[x as usize];
            if column.is_empty() {
                self.touched.push(x as usize);
            }
            column.push((top, top + length as i32 - 1));
        }
    }

    fn finish(&mut self) {
        self.touched.sort_unstable();
        self.low = usize::MAX;
        self.high = 0;
        for &x in &self.touched {
            let column = &mut self.columns[x];
            column.sort_unstable();
            let first = self.runs.len() as u32;
            let (mut start, mut end) = column[0];
            for &(a, b) in &column[1..] {
                if a > end + 1 {
                    self.runs.push((x as u32, start as u32, (end - start + 1) as u32));
                    (start, end) = (a, b);
                } else {
                    end = end.max(b);
                }
            }
            self.runs.push((x as u32, start as u32, (end - start + 1) as u32));
            self.column_runs[x] = (first, self.runs.len() as u32);
            self.low = self.low.min(x);
            self.high = self.high.max(x);
        }
    }

    /// Adds a kernel to the cells of the runs it reaches.
    fn add_kernel(&self, influence: &mut [f32], height: usize, cx: i32, cy: i32, kernel: &[f32], radius: i32) {
        let size = (2 * radius + 1) as usize;
        let (low, high) = (cy - radius, cy + radius);
        let (first_x, last_x) = (cx - radius, cx + radius);
        if last_x < 0 {
            return;
        }
        // Only the columns with runs, which `touched` holds in order.
        let from = self.touched.partition_point(|&x| (x as i32) < first_x);
        for &x in &self.touched[from..] {
            let x = x as i32;
            if x > last_x {
                break;
            }
            let (a, b) = self.column_runs[x as usize];
            for &(_, top, length) in &self.runs[a as usize..b as usize] {
                let first = (top as i32).max(low);
                let last = (top as i32 + length as i32 - 1).min(high);
                if first > last {
                    continue;
                }
                let count = (last - first + 1) as usize;
                let target = &mut influence[x as usize * height + first as usize..][..count];
                let source = &kernel[(x - cx + radius) as usize * size + (first - cy + radius) as usize..][..count];
                for (t, s) in target.iter_mut().zip(source) {
                    *t += *s;
                }
            }
        }
    }
}

/// What labels are placed from: the grid and each side's cells per column and row.
pub struct LabelGrid<'a> {
    pub regions: &'a [u8],
    pub height: usize,
    pub column_counts: &'a [Vec<u32>],
    pub row_counts: &'a [Vec<u32>],
}

/// Places the labels of the `changed` sides (see `Territory::place_labels`).
pub fn place_centres(grid: &LabelGrid, changed: &[bool], centres: &mut [Option<(usize, usize)>], scratch: &mut CentreScratch) {
    let (regions, h) = (grid.regions, grid.height);
    let side_count = centres.len();
    // Each side's bounding box: x0, x1, y0, y1 (inclusive), from its cell counts.
    let boxes: Vec<(usize, usize, usize, usize)> = (0..side_count)
        .map(|side| {
            let (columns, rows) = (&grid.column_counts[side], &grid.row_counts[side]);
            match (columns.iter().position(|&c| c > 0), rows.iter().position(|&c| c > 0)) {
                (Some(x0), Some(y0)) => (x0, columns.iter().rposition(|&c| c > 0).unwrap(), y0, rows.iter().rposition(|&c| c > 0).unwrap()),
                _ => (usize::MAX, 0, usize::MAX, 0),
            }
        })
        .collect();
    for side in 0..side_count {
        if !changed.get(side).copied().unwrap_or(true) {
            continue;
        }
        let (x0, x1, y0, y1) = boxes[side];
        if x0 == usize::MAX {
            centres[side] = None;
            continue;
        }
        // The side's cells as runs per column (x, first row, last row), in x-major
        // order, joined into 4-connected pieces: runs in neighbouring columns that
        // share a row belong together.
        let runs = &mut scratch.runs;
        runs.clear();
        let mut column_start = 0usize;
        let parent = &mut scratch.parent;
        parent.clear();
        for x in x0..=x1 {
            let column = &regions[x * h..(x + 1) * h];
            let previous = column_start..runs.len();
            column_start = runs.len();
            let mut y = y0;
            while y <= y1 {
                if column[y] as usize != side {
                    y += 1;
                    continue;
                }
                let top = y;
                while y <= y1 && column[y] as usize == side {
                    y += 1;
                }
                runs.push((x as u32, top as u32, (y - 1) as u32));
                parent.push((runs.len() - 1) as u32);
            }
            // Join with the overlapping runs of the previous column.
            let (mut a, mut b) = (previous.start, column_start);
            while a < previous.end && b < runs.len() {
                let (pa, pb) = (runs[a], runs[b]);
                if pa.1 <= pb.2 && pb.1 <= pa.2 {
                    union(parent, a as u32, b as u32);
                }
                if pa.2 < pb.2 {
                    a += 1;
                } else {
                    b += 1;
                }
            }
        }
        // The largest piece; of equal ones, the one whose first cell comes first.
        let sizes = &mut scratch.sizes;
        sizes.clear();
        sizes.resize(runs.len(), 0);
        for i in 0..runs.len() {
            let root = find(parent, i as u32) as usize;
            sizes[root] += (runs[i].2 - runs[i].1 + 1) as usize;
        }
        let mut largest = 0usize;
        for i in 0..runs.len() {
            if parent[i] as usize == i && sizes[i] > sizes[largest] {
                largest = i;
            }
        }
        // Its box, then the chamfer distance inside it with a border of zeros.
        let (mut px0, mut px1, mut py0, mut py1) = (usize::MAX, 0usize, usize::MAX, 0usize);
        for i in 0..runs.len() {
            if find(parent, i as u32) as usize == largest {
                let (x, top, bottom) = runs[i];
                px0 = px0.min(x as usize);
                px1 = px1.max(x as usize);
                py0 = py0.min(top as usize);
                py1 = py1.max(bottom as usize);
            }
        }
        let (bw, bh) = (px1 - px0 + 1, py1 - py0 + 1);
        let (pw, ph) = (bw + 2, bh + 2);
        let d = &mut scratch.distance;
        d.clear();
        d.resize(pw * ph, 0);
        for i in 0..runs.len() {
            if parent[i] as usize == largest || find(parent, i as u32) as usize == largest {
                let (x, top, bottom) = runs[i];
                // A piece near the bottom of the map can start below the
                // entire first padded column. Subtract its origin from y only.
                let base = (x as usize - px0 + 1) * ph + 1;
                d[base + (top as usize - py0)..=base + (bottom as usize - py0)].fill(u32::MAX);
            }
        }
        for x in 1..=bw {
            for y in 1..=bh {
                let i = x * ph + y;
                if d[i] != 0 {
                    d[i] = d[i].min(d[i - ph] + 3).min(d[i - 1] + 3).min(d[i - ph - 1] + 4).min(d[i - ph + 1] + 4);
                }
            }
        }
        for x in (1..=bw).rev() {
            for y in (1..=bh).rev() {
                let i = x * ph + y;
                if d[i] != 0 {
                    d[i] = d[i].min(d[i + ph] + 3).min(d[i + 1] + 3).min(d[i + ph + 1] + 4).min(d[i + ph - 1] + 4);
                }
            }
        }
        let mut best = (0usize, 0u32);
        for x in 1..=bw {
            for y in 1..=bh {
                let value = d[x * ph + y];
                if value > best.1 {
                    best = ((x - 1) * bh + y - 1, value);
                }
            }
        }
        let mut centre = (px0 + best.0 / bh, py0 + best.0 % bh);
        // The previous cell stays while it is in the piece (a nonzero distance)
        // and deep enough.
        if let Some((qx, qy)) = centres[side] {
            if (px0..=px1).contains(&qx) && (py0..=py1).contains(&qy) {
                let deep = d[(qx - px0 + 1) * ph + qy - py0 + 1] as u64;
                if deep > 0 && deep * CENTRE_KEEP.1 as u64 >= best.1 as u64 * CENTRE_KEEP.0 as u64 {
                    centre = (qx, qy);
                }
            }
        }
        centres[side] = Some(centre);
    }
}
