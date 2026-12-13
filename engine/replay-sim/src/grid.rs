//! A uniform grid for finding units near a point. Queries return unit ids in
//! ascending order, the order the reference engine scans units in.

use crate::geom::Vec2;

pub struct Grid {
    cell: f64,
    columns: usize,
    rows: usize,
    heads: Vec<u32>,
    next: Vec<u32>,
    /// Per cell, a bit for each side with a unit in it (see `build_sides`).
    sides: Vec<u64>,
}

const NONE: u32 = u32::MAX;

/// Wider than every contact distance (24, 34.2 and 36), so one cell of reach finds
/// them all despite rounding at cell borders.
pub const CELL: f64 = 40.0;
/// Wider than the 100 within which an enemy blocks healing.
pub const HEAL_CELL: f64 = 105.0;

impl Grid {
    pub fn new(cell: f64) -> Grid {
        Grid { cell, columns: 0, rows: 0, heads: Vec::new(), next: Vec::new(), sides: Vec::new() }
    }

    fn coordinates(&self, p: Vec2) -> (usize, usize) {
        // Clamping is monotone and never stretches distances, so points within one
        // cell of each other stay within one cell after it.
        let x = (p.x / self.cell).floor();
        let y = (p.y / self.cell).floor();
        let x = if x.is_nan() { 0.0 } else { x.clamp(0.0, (self.columns - 1) as f64) };
        let y = if y.is_nan() { 0.0 } else { y.clamp(0.0, (self.rows - 1) as f64) };
        (x as usize, y as usize)
    }

    /// Indexes the given units by position. `ids` must be ascending.
    pub fn build(&mut self, width: usize, height: usize, ids: &[usize], position: impl Fn(usize) -> Vec2) {
        self.columns = (width as f64 / self.cell).ceil() as usize + 1;
        self.rows = (height as f64 / self.cell).ceil() as usize + 1;
        self.heads.clear();
        self.heads.resize(self.columns * self.rows, NONE);
        let count = ids.iter().copied().max().map_or(0, |m| m + 1);
        self.next.clear();
        self.next.resize(count, NONE);
        // Inserting in descending order leaves each cell's list ascending.
        for &id in ids.iter().rev() {
            let (x, y) = self.coordinates(position(id));
            let cell = y * self.columns + x;
            self.next[id] = self.heads[cell];
            self.heads[cell] = id as u32;
        }
    }

    /// Notes each cell's sides, from the units' sides (by id) as the grid was built.
    pub fn build_sides(&mut self, side: impl Fn(usize) -> usize) {
        self.sides.clear();
        self.sides.resize(self.heads.len(), 0);
        for cell in 0..self.heads.len() {
            let mut id = self.heads[cell];
            while id != NONE {
                self.sides[cell] |= 1u64 << (side(id as usize) & 63);
                id = self.next[id as usize];
            }
        }
    }

    /// The sides with units in the cells within `reach` cells of `p` (`build_sides`).
    pub fn sides_near(&self, p: Vec2, reach: usize) -> u64 {
        if self.heads.is_empty() {
            return 0;
        }
        let (cx, cy) = self.coordinates(p);
        let mut mask = 0;
        for y in cy.saturating_sub(reach)..=(cy + reach).min(self.rows - 1) {
            for x in cx.saturating_sub(reach)..=(cx + reach).min(self.columns - 1) {
                mask |= self.sides[y * self.columns + x];
            }
        }
        mask
    }

    /// Units in the cells within `reach` cells of `p`, ascending by id.
    pub fn near(&self, p: Vec2, reach: usize, out: &mut Vec<usize>) {
        self.near_unordered(p, reach, out);
        out.sort_unstable();
    }

    /// The same units in no particular order.
    pub fn near_unordered(&self, p: Vec2, reach: usize, out: &mut Vec<usize>) {
        out.clear();
        if self.heads.is_empty() {
            return;
        }
        let (cx, cy) = self.coordinates(p);
        for y in cy.saturating_sub(reach)..=(cy + reach).min(self.rows - 1) {
            for x in cx.saturating_sub(reach)..=(cx + reach).min(self.columns - 1) {
                let mut id = self.heads[y * self.columns + x];
                while id != NONE {
                    out.push(id as usize);
                    id = self.next[id as usize];
                }
            }
        }
    }
}

/// A unit in a `PointGrid`: where it is, its id and its side.
#[derive(Clone, Copy, Default)]
pub struct Point {
    pub x: f64,
    pub y: f64,
    pub id: u32,
    pub side: u32,
}

/// A uniform grid whose cells hold their units' positions and sides side by side,
/// sorted by cell and then by id, so a query reads a few contiguous runs of memory.
/// Cells are found as in `Grid`.
pub struct PointGrid {
    cell: f64,
    columns: usize,
    rows: usize,
    /// Each cell's first point; the cell after it starts where it ends.
    start: Vec<u32>,
    points: Vec<Point>,
    cells: Vec<u32>,
    fill: Vec<u32>,
}

impl PointGrid {
    pub fn new(cell: f64) -> PointGrid {
        PointGrid { cell, columns: 0, rows: 0, start: Vec::new(), points: Vec::new(), cells: Vec::new(), fill: Vec::new() }
    }

    fn coordinates(&self, x: f64, y: f64) -> (usize, usize) {
        let x = (x / self.cell).floor();
        let y = (y / self.cell).floor();
        let x = if x.is_nan() { 0.0 } else { x.clamp(0.0, (self.columns - 1) as f64) };
        let y = if y.is_nan() { 0.0 } else { y.clamp(0.0, (self.rows - 1) as f64) };
        (x as usize, y as usize)
    }

    /// Indexes the given units. `ids` must be ascending.
    pub fn build(&mut self, width: usize, height: usize, ids: &[usize], point: impl Fn(usize) -> (Vec2, usize)) {
        self.columns = (width as f64 / self.cell).ceil() as usize + 1;
        self.rows = (height as f64 / self.cell).ceil() as usize + 1;
        let cells = self.columns * self.rows;
        self.start.clear();
        self.start.resize(cells + 1, 0);
        self.cells.clear();
        self.points.clear();
        self.points.resize(ids.len(), Point::default());
        let mut staged = std::mem::take(&mut self.cells);
        for &id in ids {
            let (p, _) = point(id);
            let (x, y) = self.coordinates(p.x, p.y);
            let cell = (y * self.columns + x) as u32;
            staged.push(cell);
            self.start[cell as usize + 1] += 1;
        }
        for c in 0..cells {
            self.start[c + 1] += self.start[c];
        }
        // Filling in id order keeps each cell ascending by id.
        self.fill.clone_from(&self.start);
        for (k, &id) in ids.iter().enumerate() {
            let (p, side) = point(id);
            let slot = &mut self.fill[staged[k] as usize];
            self.points[*slot as usize] = Point { x: p.x, y: p.y, id: id as u32, side: side as u32 };
            *slot += 1;
        }
        self.cells = staged;
    }

    /// The points in the cells within `reach` cells of (x, y), each row of cells in
    /// order of cell and id.
    #[inline]
    pub fn for_near(&self, x: f64, y: f64, reach: usize, mut visit: impl FnMut(&Point)) {
        if self.start.is_empty() {
            return;
        }
        let (cx, cy) = self.coordinates(x, y);
        let (x0, x1) = (cx.saturating_sub(reach), (cx + reach).min(self.columns - 1));
        for row in cy.saturating_sub(reach)..=(cy + reach).min(self.rows - 1) {
            let (a, b) = (self.start[row * self.columns + x0] as usize, self.start[row * self.columns + x1 + 1] as usize);
            for point in &self.points[a..b] {
                visit(point);
            }
        }
    }

    /// Whether any point in reach passes `test`; stops at the first.
    #[inline]
    pub fn any_near(&self, x: f64, y: f64, reach: usize, mut test: impl FnMut(&Point) -> bool) -> bool {
        if self.start.is_empty() {
            return false;
        }
        let (cx, cy) = self.coordinates(x, y);
        let (x0, x1) = (cx.saturating_sub(reach), (cx + reach).min(self.columns - 1));
        for row in cy.saturating_sub(reach)..=(cy + reach).min(self.rows - 1) {
            let (a, b) = (self.start[row * self.columns + x0] as usize, self.start[row * self.columns + x1 + 1] as usize);
            if self.points[a..b].iter().any(&mut test) {
                return true;
            }
        }
        false
    }
}

