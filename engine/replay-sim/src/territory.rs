//! Native influence grid: x-major float32 sums, then stable side-order argmax.

use crate::contours;
use crate::geom::{trunc_i32, Vec2};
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

/// An influencing unit's side and grid cell.
type Cell = (usize, i32, i32);

pub struct Territory {
    pub width: usize,
    pub height: usize,
    side_count: usize,
    /// The grid, x-major. Replaced only when it changes; `version` counts replacements.
    pub regions: Option<Vec<u8>>,
    pub version: u64,
    pub city_colors: Vec<usize>,
    /// Units that influenced the latest update, by unit id.
    pub influence_units: Vec<bool>,
    // The grid depends only on each influencing unit's cell and the city colors.
    inputs: Vec<i32>,
    previous_inputs: Vec<i32>,
    influence: Vec<Vec<f32>>,
    /// Each side's outline and the side version it was extracted for.
    contours: Vec<Polygons>,
    contour_versions: Vec<u64>,
    /// Counts changes to each side's cells: a side's outline and label depend only on them.
    pub side_versions: Vec<u64>,
    // What the influence sums were made from.
    cells: Vec<Option<Cell>>,
    computed_city_colors: Vec<usize>,
    dirty: Vec<bool>,
    /// Where each side's name and stats are drawn, in grid cells (see `update_centres`).
    pub centres: Vec<Option<(usize, usize)>>,
    centres_dirty: Vec<bool>,
    updates: u64,
    centre_scratch: CentreScratch,
}

/// Buffers reused by update_centres.
#[derive(Default)]
struct CentreScratch {
    piece: Vec<u32>,
    stack: Vec<usize>,
    distance: Vec<u32>,
}

/// Labels are placed every this many updates (a third of a second), for the sides
/// whose territory changed since. The game places them as its territory changes;
/// placing them less often keeps large free-for-alls fast, and a label then moves
/// at most this many frames after the game's does.
const CENTRE_EVERY: u64 = 10;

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
        let (width, height) = (map_width / 10, map_height / 10);
        Territory {
            width,
            height,
            side_count,
            regions: None,
            version: 0,
            city_colors,
            influence_units: Vec::new(),
            inputs: Vec::new(),
            previous_inputs: Vec::new(),
            influence: vec![vec![0f32; width * height]; side_count],
            contours: vec![Vec::new(); side_count],
            contour_versions: vec![u64::MAX; side_count],
            side_versions: vec![0; side_count],
            cells: Vec::new(),
            computed_city_colors: Vec::new(),
            dirty: Vec::new(),
            centres: vec![None; side_count],
            centres_dirty: vec![true; side_count],
            updates: 0,
            centre_scratch: CentreScratch::default(),
        }
    }

    pub fn update(&mut self, influence_units: Vec<bool>, units: &[Unit], cities: &[Vec2]) {
        self.influence_units = influence_units;
        let influences = |unit: &Unit, set: &[bool]| set.get(unit.id).copied().unwrap_or(false) && !unit.ship;
        // Repeating an update with the same inputs leaves the grid as it is.
        self.inputs.clear();
        for unit in units {
            if influences(unit, &self.influence_units) {
                self.inputs.extend([unit.owner as i32, trunc_i32(unit.position.x / 10.0), trunc_i32(unit.position.y / 10.0)]);
            }
        }
        self.inputs.push(-1);
        self.inputs.extend(self.city_colors.iter().map(|&c| c as i32));
        if self.regions.is_some() && self.inputs == self.previous_inputs {
            return;
        }
        std::mem::swap(&mut self.inputs, &mut self.previous_inputs);
        let (w, h) = (self.width, self.height);
        let cells: Vec<Option<Cell>> = units
            .iter()
            .map(|unit| influences(unit, &self.influence_units).then(|| (unit.owner, trunc_i32(unit.position.x / 10.0), trunc_i32(unit.position.y / 10.0))))
            .collect();
        let incremental = self.regions.is_some() && self.city_colors == self.computed_city_colors;
        let mut next = self.regions.clone().unwrap_or_else(|| vec![0u8; w * h]);
        if incremental {
            // Each cell is its own float32 sum of units in order, then cities in order.
            // A cell no changed unit reaches keeps its sum, so only reached cells are
            // summed again, in the same order, which gives the same values.
            self.dirty.clear();
            self.dirty.resize(w * h, false);
            for id in 0..cells.len().max(self.cells.len()) {
                let (old, new) = (self.cells.get(id).copied().flatten(), cells.get(id).copied().flatten());
                if old != new {
                    for (_, cx, cy) in [old, new].into_iter().flatten() {
                        mark(&mut self.dirty, w, h, cx, cy, DOT_RADIUS);
                    }
                }
            }
            let runs = runs(&self.dirty, w, h);
            for side in 0..self.side_count {
                let grid = &mut self.influence[side];
                for &(x, top, length) in &runs {
                    grid[x * h + top..][..length].fill(0.0);
                }
                for &(owner, cx, cy) in cells.iter().flatten() {
                    if owner == side {
                        add_runs(grid, h, &runs, cx, cy, dot_kernel(), DOT_RADIUS);
                    }
                }
                for (city, &color) in self.city_colors.iter().enumerate() {
                    if color == side {
                        let (cx, cy) = (trunc_i32(cities[city].x / 10.0), trunc_i32(cities[city].y / 10.0));
                        add_runs(grid, h, &runs, cx, cy, city_kernel(), CITY_RADIUS);
                    }
                }
            }
            let regions = self.regions.as_ref().unwrap();
            for &(x, top, length) in &runs {
                for i in x * h + top..x * h + top + length {
                    next[i] = owner_of(&self.influence, i, regions[i]);
                }
            }
        } else {
            for side in 0..self.side_count {
                let grid = &mut self.influence[side];
                grid.fill(0.0);
                for &(owner, cx, cy) in cells.iter().flatten() {
                    if owner == side {
                        add(grid, w, h, cx, cy, dot_kernel(), DOT_RADIUS);
                    }
                }
                for (city, &color) in self.city_colors.iter().enumerate() {
                    if color == side {
                        add(grid, w, h, trunc_i32(cities[city].x / 10.0), trunc_i32(cities[city].y / 10.0), city_kernel(), CITY_RADIUS);
                    }
                }
            }
            for i in 0..next.len() {
                next[i] = match &self.regions {
                    Some(regions) => owner_of(&self.influence, i, regions[i]),
                    None => owner_of(&self.influence, i, u8::MAX),
                };
            }
            self.computed_city_colors = self.city_colors.clone();
        }
        self.cells = cells;
        if self.regions.as_ref() != Some(&next) {
            // A side's label depends only on its own cells, so only the sides that
            // gained or lost cells are placed again.
            let first = self.regions.is_none();
            if let Some(old) = &self.regions {
                for (&a, &b) in old.iter().zip(&next) {
                    if a != b {
                        for side in [a as usize, b as usize] {
                            if side < self.side_count && !self.centres_dirty[side] {
                                self.centres_dirty[side] = true;
                            }
                            if let Some(version) = self.side_versions.get_mut(side) {
                                // Once per update: the version only needs to differ.
                                *version = self.version + 1;
                            }
                        }
                    }
                }
            } else {
                self.centres_dirty.fill(true);
                self.side_versions.fill(self.version + 1);
            }
            self.regions = Some(next);
            self.version += 1;
            if first {
                self.place_labels();
            }
        }
        self.updates += 1;
        if self.updates % CENTRE_EVERY == 0 && self.centres_dirty.contains(&true) {
            self.place_labels();
        }
        for i in 0..self.city_colors.len() {
            self.city_colors[i] = self.owner_at(cities[i]);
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
        self.update_centres(&changed);
    }

    fn update_centres(&mut self, changed: &[bool]) {
        let Some(regions) = self.regions.as_ref() else { return };
        let (w, h) = (self.width, self.height);
        // Each side's bounding box: x0, x1, y0, y1 (inclusive).
        let mut boxes = vec![(usize::MAX, 0usize, usize::MAX, 0usize); self.side_count];
        for x in 0..w {
            let column = &regions[x * h..(x + 1) * h];
            for (y, &owner) in column.iter().enumerate() {
                if let Some(b) = boxes.get_mut(owner as usize) {
                    b.0 = b.0.min(x);
                    b.1 = b.1.max(x);
                    b.2 = b.2.min(y);
                    b.3 = b.3.max(y);
                }
            }
        }
        let scratch = &mut self.centre_scratch;
        for side in 0..self.side_count {
            if !changed.get(side).copied().unwrap_or(true) {
                continue;
            }
            let (x0, x1, y0, y1) = boxes[side];
            if x0 == usize::MAX {
                self.centres[side] = None;
                continue;
            }
            let (bw, bh) = (x1 - x0 + 1, y1 - y0 + 1);
            let own = |bx: usize, by: usize| regions[(x0 + bx) * h + y0 + by] as usize == side;
            // Pieces in x-major order of their first cell; keep the largest.
            let piece = &mut scratch.piece;
            piece.clear();
            piece.resize(bw * bh, u32::MAX);
            let stack = &mut scratch.stack;
            let (mut count, mut largest, mut largest_size) = (0u32, u32::MAX, 0usize);
            for start in 0..bw * bh {
                if piece[start] != u32::MAX || !own(start / bh, start % bh) {
                    continue;
                }
                let id = count;
                count += 1;
                let mut size = 0;
                piece[start] = id;
                stack.push(start);
                while let Some(i) = stack.pop() {
                    size += 1;
                    let (x, y) = (i / bh, i % bh);
                    let neighbours = [(x > 0).then(|| i - bh), (x + 1 < bw).then(|| i + bh), (y > 0).then(|| i - 1), (y + 1 < bh).then(|| i + 1)];
                    for n in neighbours.into_iter().flatten() {
                        if piece[n] == u32::MAX && own(n / bh, n % bh) {
                            piece[n] = id;
                            stack.push(n);
                        }
                    }
                }
                if size > largest_size {
                    (largest, largest_size) = (id, size);
                }
            }
            // Chamfer distance inside the largest piece, with a border of zeros.
            let (pw, ph) = (bw + 2, bh + 2);
            let d = &mut scratch.distance;
            d.clear();
            d.resize(pw * ph, 0);
            for bx in 0..bw {
                for by in 0..bh {
                    if piece[bx * bh + by] == largest {
                        d[(bx + 1) * ph + by + 1] = u32::MAX;
                    }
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
            let mut best = (0usize, 0u32);
            for x in (1..=bw).rev() {
                for y in (1..=bh).rev() {
                    let i = x * ph + y;
                    if d[i] != 0 {
                        d[i] = d[i].min(d[i + ph] + 3).min(d[i + 1] + 3).min(d[i + ph + 1] + 4).min(d[i + ph - 1] + 4);
                    }
                }
            }
            for x in 1..=bw {
                for y in 1..=bh {
                    let value = d[x * ph + y];
                    if value > best.1 {
                        best = ((x - 1) * bh + y - 1, value);
                    }
                }
            }
            let (bx, by) = (best.0 / bh, best.0 % bh);
            let mut centre = (x0 + bx, y0 + by);
            if let Some((px, py)) = self.centres[side] {
                let inside = (x0..=x1).contains(&px) && (y0..=y1).contains(&py);
                if inside {
                    let (qx, qy) = (px - x0, py - y0);
                    let deep = d[(qx + 1) * ph + qy + 1] as u64;
                    if piece[qx * bh + qy] == largest && deep * CENTRE_KEEP.1 as u64 >= best.1 as u64 * CENTRE_KEEP.0 as u64 {
                        centre = (px, py);
                    }
                }
            }
            self.centres[side] = Some(centre);
        }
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
        for side in 0..self.side_count {
            if self.contour_versions[side] != self.side_versions[side] {
                self.contours[side] = contours::extract(regions, side as u8, self.width, self.height);
                self.contour_versions[side] = self.side_versions[side];
            }
        }
        &self.contours
    }

    pub fn grid_groups(&mut self, units: &[Unit], cities: &[Vec2]) -> (Vec<Vec<Vec<usize>>>, Vec<Vec<Vec<i32>>>) {
        let side_count = self.side_count;
        let mut dots = vec![Vec::new(); side_count];
        let mut city_groups = vec![Vec::new(); side_count];
        let city_colors = self.city_colors.clone();
        let influence_units = self.influence_units.clone();
        let contours = self.contours().clone();
        for side in 0..side_count {
            let polygons = &contours[side];
            for polygon in polygons {
                let children: Vec<&Vec<Vec2>> = polygons.iter().filter(|other| contours::inside(other[0], polygon)).collect();
                let in_group = |p: Vec2| contours::inside(p, polygon) && !children.iter().any(|child| contours::inside(p, child));
                dots[side].push(
                    units
                        .iter()
                        .filter(|u| influence_units.get(u.id).copied().unwrap_or(false) && u.owner == side && in_group(u.position))
                        .map(|u| u.id)
                        .collect(),
                );
                city_groups[side].push((0..city_colors.len()).filter(|&city| city_colors[city] == side && in_group(cities[city])).map(|city| city as i32).collect());
            }
        }
        (dots, city_groups)
    }
}

/// The stable side-order argmax. A changed cell keeps its old owner (`previous`,
/// or none on the first update) while every influence is below 1e-5.
fn owner_of(influence: &[Vec<f32>], i: usize, previous: u8) -> u8 {
    let mut max = influence[0][i];
    let mut owner = 0u8;
    for (side, grid) in influence.iter().enumerate().skip(1) {
        if grid[i] >= max {
            max = grid[i];
            owner = side as u8;
        }
    }
    if previous != u8::MAX && owner != previous && max < 1e-5f32 {
        previous
    } else {
        owner
    }
}

/// The kernel window around a cell, clipped to the grid: columns, then the first row and row count.
fn window(width: usize, height: usize, cx: i32, cy: i32, radius: i32) -> Option<(std::ops::RangeInclusive<i32>, i32, usize)> {
    let top = (cy - radius).max(0);
    let length = (height as i32 - 1).min(cy + radius) - top + 1;
    (length > 0).then(|| ((cx - radius).max(0)..=(width as i32 - 1).min(cx + radius), top, length as usize))
}

fn mark(dirty: &mut [bool], width: usize, height: usize, cx: i32, cy: i32, radius: i32) {
    if let Some((columns, top, length)) = window(width, height, cx, cy, radius) {
        for x in columns {
            dirty[x as usize * height + top as usize..][..length].fill(true);
        }
    }
}

/// Runs of marked cells per column: (x, first row, row count).
fn runs(dirty: &[bool], width: usize, height: usize) -> Vec<(usize, usize, usize)> {
    let mut runs = Vec::new();
    for x in 0..width {
        let column = &dirty[x * height..(x + 1) * height];
        let mut y = 0;
        while y < height {
            if !column[y] {
                y += 1;
                continue;
            }
            let start = y;
            while y < height && column[y] {
                y += 1;
            }
            runs.push((x, start, y - start));
        }
    }
    runs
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

/// Adds the kernel only to the given runs of cells.
fn add_runs(influence: &mut [f32], height: usize, runs: &[(usize, usize, usize)], center_x: i32, center_y: i32, kernel: &[f32], radius: i32) {
    let size = (2 * radius + 1) as usize;
    let (low, high) = (center_y - radius, center_y + radius);
    for &(x, top, length) in runs {
        let x = x as i32;
        if (x - center_x).abs() > radius {
            continue;
        }
        let first = (top as i32).max(low);
        let last = (top as i32 + length as i32 - 1).min(high);
        if first > last {
            continue;
        }
        let count = (last - first + 1) as usize;
        let target = &mut influence[x as usize * height + first as usize..][..count];
        let source = &kernel[(x - center_x + radius) as usize * size + (first - center_y + radius) as usize..][..count];
        for (t, s) in target.iter_mut().zip(source) {
            *t += *s;
        }
    }
}
