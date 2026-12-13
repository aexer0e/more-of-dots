//! Binary marching squares with low-valued diagonal connectivity. Directed
//! segment assembly preserves scan order and the first-created contour ID.
//! The assembly follows scikit-image's find_contours (see THIRD-PARTY-NOTICES).

use crate::geom::Vec2;
use std::cell::RefCell;
use std::collections::VecDeque;

// Contour points are cell-edge midpoints, kept as doubled integer coordinates and
// looked up in dense tables (0 = empty, otherwise chain index + 1).
type Point = (i32, i32);

struct Chain {
    id: usize,
    points: VecDeque<Point>,
}

#[derive(Default)]
struct Tables {
    stride: usize,
    starts: Vec<u32>,
    ends: Vec<u32>,
    touched: Vec<usize>,
    mask: Vec<u8>,
}

impl Tables {
    fn prepare(&mut self, width: usize, height: usize) {
        let stride = 2 * height + 3;
        let size = (2 * width + 3) * stride;
        if self.starts.len() != size || self.stride != stride {
            self.stride = stride;
            self.starts = vec![0; size];
            self.ends = vec![0; size];
        }
    }

    fn index(&self, p: Point) -> usize {
        p.0 as usize * self.stride + p.1 as usize
    }

    fn take(table: &mut [u32], i: usize) -> Option<usize> {
        let value = std::mem::take(&mut table[i]);
        (value != 0).then(|| value as usize - 1)
    }

    fn put(table: &mut [u32], touched: &mut Vec<usize>, i: usize, chain: usize) {
        table[i] = chain as u32 + 1;
        touched.push(i);
    }

    fn reset(&mut self) {
        for &i in &self.touched {
            self.starts[i] = 0;
            self.ends[i] = 0;
        }
        self.touched.clear();
    }

    fn segment(&mut self, chains: &mut Vec<Option<Chain>>, from: Point, to: Point) {
        let (fi, ti) = (self.index(from), self.index(to));
        let tail = Tables::take(&mut self.starts, ti);
        let head = Tables::take(&mut self.ends, fi);
        match (head, tail) {
            (None, None) => {
                let id = chains.len();
                chains.push(Some(Chain { id, points: VecDeque::from([from, to]) }));
                Tables::put(&mut self.starts, &mut self.touched, fi, id);
                Tables::put(&mut self.ends, &mut self.touched, ti, id);
            }
            (None, Some(tail)) => {
                chains[tail].as_mut().unwrap().points.push_front(from);
                Tables::put(&mut self.starts, &mut self.touched, fi, tail);
            }
            (Some(head), None) => {
                chains[head].as_mut().unwrap().points.push_back(to);
                Tables::put(&mut self.ends, &mut self.touched, ti, head);
            }
            (Some(head), Some(tail)) if head == tail => {
                chains[head].as_mut().unwrap().points.push_back(to);
            }
            (Some(head), Some(tail)) => {
                if chains[tail].as_ref().unwrap().id > chains[head].as_ref().unwrap().id {
                    let moved = chains[tail].take().unwrap();
                    let chain = chains[head].as_mut().unwrap();
                    chain.points.extend(moved.points);
                    let (first, last) = (self.index(chain.points[0]), self.index(*chain.points.back().unwrap()));
                    Tables::put(&mut self.starts, &mut self.touched, first, head);
                    Tables::put(&mut self.ends, &mut self.touched, last, head);
                } else {
                    let moved = chains[head].take().unwrap();
                    let old_start = self.index(moved.points[0]);
                    self.starts[old_start] = 0;
                    let chain = chains[tail].as_mut().unwrap();
                    for p in moved.points.into_iter().rev() {
                        chain.points.push_front(p);
                    }
                    let (first, last) = (self.index(chain.points[0]), self.index(*chain.points.back().unwrap()));
                    Tables::put(&mut self.starts, &mut self.touched, first, tail);
                    Tables::put(&mut self.ends, &mut self.touched, last, tail);
                }
            }
        }
    }
}

thread_local! {
    static TABLES: RefCell<Tables> = RefCell::new(Tables::default());
}

pub fn extract(regions: &[u8], side: u8, width: usize, height: usize) -> Vec<Vec<Vec2>> {
    extract_in(regions, side, width, height, (0, width - 1, 0, height - 1))
}

/// The same outline when every cell of the side lies in the box (x0, x1, y0, y1),
/// inclusive: only the box is scanned.
pub fn extract_in(regions: &[u8], side: u8, width: usize, height: usize, bounds: (usize, usize, usize, usize)) -> Vec<Vec<Vec2>> {
    TABLES.with(|tables| extract_with(&mut tables.borrow_mut(), regions, side, width, height, bounds))
}

fn extract_with(t: &mut Tables, regions: &[u8], side: u8, width: usize, height: usize, (x0, x1, y0, y1): (usize, usize, usize, usize)) -> Vec<Vec<Vec2>> {
    t.prepare(width, height);
    let mut chains: Vec<Option<Chain>> = Vec::new();
    // The side's cells with an empty border, x-major like the grid. The mask stays
    // zero outside the box between calls.
    let stride = height + 2;
    t.mask.resize((width + 2) * stride, 0);
    let rows = y1 - y0 + 1;
    let mut occupied = vec![false; width + 2];
    for x in x0..=x1 {
        let column = &regions[x * height + y0..][..rows];
        let target = &mut t.mask[(x + 1) * stride + 1 + y0..][..rows];
        for (m, &r) in target.iter_mut().zip(column) {
            *m = (r == side) as u8;
        }
        occupied[x + 1] = target.contains(&1);
    }
    let mask = std::mem::take(&mut t.mask);
    // Cells outside the box are empty, so only pairs of columns and rows that
    // reach it can hold a segment; the scan order is unchanged.
    for x in x0..=(x1 + 1).min(width) {
        if !occupied[x] && !occupied[x + 1] {
            continue;
        }
        let (left, right) = (&mask[x * stride..(x + 1) * stride], &mask[(x + 1) * stride..(x + 2) * stride]);
        for y in y0..=(y1 + 1).min(height) {
            let code = left[y] | (left[y + 1] << 1) | (right[y] << 2) | (right[y + 1] << 3);
            if code == 0 || code == 15 {
                continue;
            }
            let (x2, y2) = (2 * x as i32, 2 * y as i32);
            let top = (x2, y2 + 1);
            let bottom = (x2 + 2, y2 + 1);
            let left = (x2 + 1, y2);
            let right = (x2 + 1, y2 + 2);
            match code {
                1 => t.segment(&mut chains, top, left),
                2 => t.segment(&mut chains, right, top),
                3 => t.segment(&mut chains, right, left),
                4 => t.segment(&mut chains, left, bottom),
                5 => t.segment(&mut chains, top, bottom),
                6 => {
                    t.segment(&mut chains, right, top);
                    t.segment(&mut chains, left, bottom);
                }
                7 => t.segment(&mut chains, right, bottom),
                8 => t.segment(&mut chains, bottom, right),
                9 => {
                    t.segment(&mut chains, top, left);
                    t.segment(&mut chains, bottom, right);
                }
                10 => t.segment(&mut chains, bottom, top),
                11 => t.segment(&mut chains, bottom, left),
                12 => t.segment(&mut chains, left, right),
                13 => t.segment(&mut chains, top, right),
                14 => t.segment(&mut chains, left, top),
                _ => {}
            }
        }
    }
    t.reset();
    t.mask = mask;
    for x in x0..=x1 {
        t.mask[(x + 1) * stride + 1 + y0..][..rows].fill(0);
    }
    let mut polygons: Vec<Vec<Vec2>> = chains
        .into_iter()
        .flatten()
        .map(|chain| simplify(chain.points.into_iter().map(|(x, y)| Vec2::new(x as f64 / 2.0, y as f64 / 2.0)), width, height))
        .collect();
    if side == 0 {
        let (w, h) = (width as f64, height as f64);
        for polygon in polygons.iter_mut() {
            if polygon.len() > 2 && !polygon.iter().any(|p| p.x == -10.0 || p.x == (w + 1.0) * 10.0 || p.y == -10.0 || p.y == (h + 1.0) * 10.0) {
                let n = polygon.len();
                polygon[0] = (polygon[0] - polygon[1]) * 0.5 * 3.0 + polygon[1];
                polygon[n - 1] = (polygon[n - 1] - polygon[n - 2]) * 0.5 * 3.0 + polygon[n - 2];
            }
        }
    }
    polygons
}

/// A marching-squares segment, from and to, in doubled cell coordinates.
pub type Segment = ((i32, i32), (i32, i32));

/// The segments between cell columns `x - 1` and `x` (`x` from 0 to the width),
/// in the order the full scan makes them.
pub fn column_segments(regions: &[u8], side: u8, width: usize, height: usize, x: usize, out: &mut Vec<Segment>) {
    out.clear();
    let column = |c: usize| (c < width).then(|| &regions[c * height..(c + 1) * height]);
    let (left, right) = (if x > 0 { column(x - 1) } else { None }, column(x));
    let cell = |col: Option<&[u8]>, row: usize| -> u8 { col.map_or(0, |c| (row >= 1 && row <= height && c[row - 1] == side) as u8) };
    if left.is_none_or(|c| !c.contains(&side)) && right.is_none_or(|c| !c.contains(&side)) {
        return;
    }
    for y in 0..height + 1 {
        let code = cell(left, y) | (cell(left, y + 1) << 1) | (cell(right, y) << 2) | (cell(right, y + 1) << 3);
        if code == 0 || code == 15 {
            continue;
        }
        let (x2, y2) = (2 * x as i32, 2 * y as i32);
        let top = (x2, y2 + 1);
        let bottom = (x2 + 2, y2 + 1);
        let left = (x2 + 1, y2);
        let right = (x2 + 1, y2 + 2);
        match code {
            1 => out.push((top, left)),
            2 => out.push((right, top)),
            3 => out.push((right, left)),
            4 => out.push((left, bottom)),
            5 => out.push((top, bottom)),
            6 => {
                out.push((right, top));
                out.push((left, bottom));
            }
            7 => out.push((right, bottom)),
            8 => out.push((bottom, right)),
            9 => {
                out.push((top, left));
                out.push((bottom, right));
            }
            10 => out.push((bottom, top)),
            11 => out.push((bottom, left)),
            12 => out.push((left, right)),
            13 => out.push((top, right)),
            14 => out.push((left, top)),
            _ => {}
        }
    }
}

/// The outline from the segments of each column pair in order: the same as
/// `extract` from the grid they were made from.
pub fn assemble(columns: &[Vec<Segment>], side: u8, width: usize, height: usize) -> Vec<Vec<Vec2>> {
    TABLES.with(|tables| {
        let t = &mut *tables.borrow_mut();
        t.prepare(width, height);
        let mut chains: Vec<Option<Chain>> = Vec::new();
        for segments in columns {
            for &(from, to) in segments {
                t.segment(&mut chains, from, to);
            }
        }
        t.reset();
        finish(chains, side, width, height)
    })
}

fn finish(chains: Vec<Option<Chain>>, side: u8, width: usize, height: usize) -> Vec<Vec<Vec2>> {
    let mut polygons: Vec<Vec<Vec2>> = chains
        .into_iter()
        .flatten()
        .map(|chain| simplify(chain.points.into_iter().map(|(x, y)| Vec2::new(x as f64 / 2.0, y as f64 / 2.0)), width, height))
        .collect();
    if side == 0 {
        let (w, h) = (width as f64, height as f64);
        for polygon in polygons.iter_mut() {
            if polygon.len() > 2 && !polygon.iter().any(|p| p.x == -10.0 || p.x == (w + 1.0) * 10.0 || p.y == -10.0 || p.y == (h + 1.0) * 10.0) {
                let n = polygon.len();
                polygon[0] = (polygon[0] - polygon[1]) * 0.5 * 3.0 + polygon[1];
                polygon[n - 1] = (polygon[n - 1] - polygon[n - 2]) * 0.5 * 3.0 + polygon[n - 2];
            }
        }
    }
    polygons
}

fn simplify(source: impl ExactSizeIterator<Item = Vec2>, width: usize, height: usize) -> Vec<Vec2> {
    let (w, h) = (width as f64, height as f64);
    let n = source.len();
    let mut points = Vec::with_capacity(n);
    let mut boundary = Vec::with_capacity(n);
    let mut corners = Vec::with_capacity(n);
    for p in source {
        let p = p - Vec2::new(0.5, 0.5);
        let x_edge = p.x <= 0.5 || p.x >= w - 0.5;
        let y_edge = p.y <= 0.5 || p.y >= h - 0.5;
        points.push(Vec2::new(
            if p.x <= 0.5 { -1.0 } else if p.x >= w - 0.5 { w + 1.0 } else { p.x },
            if p.y <= 0.5 { -1.0 } else if p.y >= h - 0.5 { h + 1.0 } else { p.y },
        ));
        boundary.push(x_edge || y_edge);
        corners.push(x_edge && y_edge);
    }
    (0..n)
        .filter(|&i| corners[i] || !(boundary[i] && boundary[(i + n - 1) % n] && boundary[(i + 1) % n]))
        .map(|i| points[i] * 10.0)
        .collect()
}

pub fn inside(point: Vec2, polygon: &[Vec2]) -> bool {
    let mut crossings = 0;
    let n = polygon.len();
    for i in 0..n {
        let a = polygon[i];
        let b = polygon[(i + 1) % n];
        if (point.x - a.x).abs() <= 1e-8 + 1e-5 * a.x.abs() && (point.y - a.y).abs() <= 1e-8 + 1e-5 * a.y.abs() {
            return false;
        }
        if (a.y > point.y) != (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y + 1e-12) + a.x {
            crossings += 1;
        }
    }
    crossings % 2 == 1
}

/// A polygon with its edges filed by 10 px bands of y, for many `inside` tests:
/// each test looks only at the edges of its point's band and the next ones, and
/// gives the same answer as `inside`.
#[derive(Clone, Default)]
pub struct Indexed {
    bounds: (f64, f64, f64, f64),
    first_band: i64,
    bands: Vec<Vec<u32>>,
}

const BAND: f64 = 10.0;

impl Indexed {
    /// The index of `polygon`, which `inside` is then given with it.
    pub fn new(polygon: &[Vec2]) -> Indexed {
        let bounds = polygon.iter().fold((f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY), |b, v| (b.0.min(v.x), b.1.max(v.x), b.2.min(v.y), b.3.max(v.y)));
        if polygon.is_empty() {
            return Indexed { bounds, first_band: 0, bands: Vec::new() };
        }
        let first_band = (bounds.2 / BAND).floor() as i64;
        let last_band = (bounds.3 / BAND).floor() as i64;
        let mut bands = vec![Vec::new(); (last_band - first_band + 1) as usize];
        let n = polygon.len();
        for i in 0..n {
            let (a, b) = (polygon[i], polygon[(i + 1) % n]);
            let (low, high) = ((a.y.min(b.y) / BAND).floor() as i64, (a.y.max(b.y) / BAND).floor() as i64);
            for band in low..=high {
                bands[(band - first_band) as usize].push(i as u32);
            }
        }
        Indexed { bounds, first_band, bands }
    }

    /// `inside(point, polygon)`. A point more than a pixel outside the polygon's box is
    /// outside: the ray to its right crosses no edge, or crosses every edge an even
    /// number of times. Otherwise only edges whose y range holds the point can be
    /// crossed, and only vertices within a band of it can be near it: both lie in its
    /// band and the next ones.
    pub fn inside(&self, polygon: &[Vec2], point: Vec2) -> bool {
        let b = self.bounds;
        if !(point.x >= b.0 - 1.0 && point.x <= b.1 + 1.0 && point.y >= b.2 - 1.0 && point.y <= b.3 + 1.0) {
            return false;
        }
        let n = polygon.len();
        let band = (point.y / BAND).floor() as i64 - self.first_band;
        let mut crossings = 0;
        for near in band - 1..=band + 1 {
            if near < 0 || near as usize >= self.bands.len() {
                continue;
            }
            for &i in &self.bands[near as usize] {
                let i = i as usize;
                let (a, b) = (polygon[i], polygon[(i + 1) % n]);
                if (point.x - a.x).abs() <= 1e-8 + 1e-5 * a.x.abs() && (point.y - a.y).abs() <= 1e-8 + 1e-5 * a.y.abs() {
                    return false;
                }
                // Each edge counts once, from the point's own band.
                if near == band && (a.y > point.y) != (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y + 1e-12) + a.x {
                    crossings += 1;
                }
            }
        }
        crossings % 2 == 1
    }
}
