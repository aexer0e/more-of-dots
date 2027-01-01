//! King of the Mountain (War of Dots 1.5.4): the game places a neutral city, the
//! hill, where it is fairest to every side, thins the armies, and the side that
//! holds the hill for seven minutes in all wins. Replays of official maps record only
//! the map's number, so the setup is worked out here as the game does it. Checked
//! against the game's own setup of every official map (docs/replay-player-integration.md).

use crate::geom::{trunc_i32, Vec2};
use crate::surface::MapSurface;

/// The city color of a city no side holds. It is also the territory grid's mark for
/// cells no side holds.
pub const NEUTRAL: usize = u8::MAX as usize;

/// Frames a side holds the hill to win: seven minutes at 30 a second.
pub const SCORE_TARGET: u32 = 12_600;

/// The ground kept around the hill: no capital within it, other cities there are
/// dropped and mountains there become plains.
pub const CLEARING: i64 = 84;
/// Units this close to the hill are dropped.
const UNIT_CLEARING: f64 = 48.0;
/// A side loses a fifth of its units of each type, as many as the smallest side does.
const THINNING: usize = 5;
const CELL: usize = 10;
/// The water around a cell is counted within this many cells.
const REACH: i64 = 8;
const WATER: [u8; 3] = [39, 155, 255];

/// Cities the match is decided by, and how.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Objectives {
    /// Cities that score a point each frame for the side holding them.
    pub cities: Vec<usize>,
    /// The points a side wins at.
    pub target: Option<u32>,
    /// Cities no side holds at the start.
    pub neutral: Vec<usize>,
    /// Whether holding the capitals and 80% of the cities does not win the match.
    pub no_city_victory: bool,
}

/// The parts of a map's layout the setup changes.
pub struct Layout<'a> {
    pub infantry: &'a mut Vec<Vec<Vec2>>,
    pub tanks: &'a mut Vec<Vec<Vec2>>,
    pub motorised: &'a mut Vec<Vec<Vec2>>,
    pub cities: &'a mut Vec<Vec2>,
    pub capitals: &'a mut Vec<i32>,
}

/// Turns a classic layout into a King of the Mountain one. `image` is the map image
/// before it is scaled to `width` by `height`.
pub fn prepare(layout: &mut Layout, image: &MapSurface, width: usize, height: usize) -> Objectives {
    let hill = place(layout, image, width, height);
    for units in [&mut *layout.infantry, &mut *layout.tanks, &mut *layout.motorised] {
        for side in units.iter_mut() {
            side.retain(|&unit| (unit - hill).length_squared() > UNIT_CLEARING * UNIT_CLEARING);
        }
    }
    let kept: Vec<usize> = (0..layout.cities.len()).filter(|&city| (layout.cities[city] - hill).length_squared() >= (CLEARING * CLEARING) as f64).collect();
    *layout.capitals = layout.capitals.iter().filter_map(|&capital| kept.iter().position(|&city| city as i32 == capital)).map(|city| city as i32).collect();
    *layout.cities = kept.iter().map(|&city| layout.cities[city]).chain([hill]).collect();
    thin(layout);
    let hill = layout.cities.len() - 1;
    Objectives { cities: vec![hill], target: Some(SCORE_TARGET), neutral: vec![hill], no_city_victory: true }
}

/// Every side's infantry and tanks, side by side, as the game lists them.
fn fighters(layout: &Layout) -> Vec<(usize, Vec2)> {
    (0..layout.infantry.len()).flat_map(|side| layout.infantry[side].iter().chain(&layout.tanks[side]).map(move |&unit| (side, unit))).collect()
}

fn nearest(units: &[(usize, Vec2)], point: Vec2) -> Option<(usize, Vec2)> {
    let mut best: Option<(f64, (usize, Vec2))> = None;
    for &unit in units {
        let distance = (unit.1 - point).length_squared();
        if best.is_none_or(|(least, _)| distance < least) {
            best = Some((distance, unit));
        }
    }
    best.map(|(_, unit)| unit)
}

/// Drops the same number of infantry, and of tanks, from every side, evenly spread
/// from west to east. The unit nearest to each city always stays.
fn thin(layout: &mut Layout) {
    let units = fighters(layout);
    let holding: Vec<Vec2> = layout.cities.iter().filter_map(|&city| nearest(&units, city)).map(|(_, unit)| unit).collect();
    for kind in [&mut *layout.infantry, &mut *layout.tanks] {
        for side in kind.iter_mut() {
            side.sort_by(|a, b| a.x.total_cmp(&b.x));
        }
        let spare: Vec<Vec<usize>> = kind.iter().map(|side| (0..side.len()).filter(|&i| !holding.contains(&side[i])).collect()).collect();
        let count = kind.iter().map(|side| side.len() / THINNING).chain(spare.iter().map(Vec::len)).min().unwrap_or(0);
        for (side, spare) in kind.iter_mut().zip(&spare) {
            let dropped: Vec<usize> = (0..count).map(|i| spare[i * spare.len() / count]).collect();
            let mut at = 0..side.len();
            side.retain(|_| !dropped.contains(&at.next().unwrap()));
        }
    }
}

/// The cell where the sides' territories are nearest to equally far, then nearest to
/// the middle of the map. Water, shores and the ground around capitals are left out.
fn place(layout: &Layout, image: &MapSurface, width: usize, height: usize) -> Vec2 {
    let (w, h) = (width / CELL, height / CELL);
    let sides = layout.infantry.len();
    let units = fighters(layout);
    let mut held: Vec<Vec<bool>> = vec![vec![false; w * h]; sides];
    let cell = |p: Vec2| (trunc_i32(p.x / CELL as f64).clamp(0, w as i32 - 1) as usize) * h + trunc_i32(p.y / CELL as f64).clamp(0, h as i32 - 1) as usize;
    for &(side, unit) in &units {
        held[side][cell(unit)] = true;
    }
    for &city in layout.cities.iter() {
        if let Some((side, _)) = nearest(&units, city) {
            held[side][cell(city)] = true;
        }
    }
    // Each cell belongs to the side with the nearest unit or city.
    let mut owner = vec![0usize; w * h];
    let mut least = vec![i64::MAX; w * h];
    for (side, held) in held.iter().enumerate() {
        for (i, distance) in squared_distances(held, w, h).into_iter().enumerate() {
            if distance < least[i] {
                (least[i], owner[i]) = (distance, side);
            }
        }
    }
    let mut score = vec![0i64; w * h];
    for side in 0..sides {
        let own: Vec<bool> = owner.iter().map(|&o| o == side).collect();
        for (score, distance) in score.iter_mut().zip(squared_distances(&own, w, h)) {
            *score += distance * distance;
        }
    }
    let middle = |x: usize, y: usize| ((x * CELL + CELL / 2) as i64, (y * CELL + CELL / 2) as i64);
    let water: Vec<bool> = (0..w * h)
        .map(|i| {
            let (x, y) = middle(i / h, i % h);
            let at = (y as usize * image.height / height * image.width + x as usize * image.width / width) * 3;
            image.pixels[at..at + 3] == WATER
        })
        .collect();
    let disk: Vec<(i64, i64)> = (-REACH..=REACH).flat_map(|x| (-REACH..=REACH).map(move |y| (x, y))).filter(|(x, y)| x * x + y * y <= REACH * REACH).collect();
    let dry = |i: usize| {
        let (x, y) = ((i / h) as i64, (i % h) as i64);
        // Off the map counts as water.
        let wet = disk.iter().filter(|(dx, dy)| {
            let (x, y) = (x + dx, y + dy);
            x < 0 || y < 0 || x >= w as i64 || y >= h as i64 || water[x as usize * h + y as usize]
        });
        !water[i] && wet.count() * 10 <= disk.len() * 3
    };
    let capitals: Vec<Vec2> = layout.capitals.iter().filter_map(|&city| layout.cities.get(usize::try_from(city).ok()?).copied()).collect();
    let clear = |i: usize| {
        let (x, y) = middle(i / h, i % h);
        capitals.iter().all(|&capital| (Vec2::new(x as f64, y as f64) - capital).length_squared() > (CLEARING * CLEARING) as f64)
    };
    // The first of the best cells, column by column.
    let rank = |&i: &usize| {
        let (x, y) = middle(i / h, i % h);
        let (dx, dy) = (x - width as i64 / 2, y - height as i64 / 2);
        (score[i], dx * dx + dy * dy)
    };
    let best = (0..w * h).filter(|&i| clear(i) && dry(i)).min_by_key(rank).or_else(|| (0..w * h).min_by_key(rank)).unwrap_or(0);
    let (x, y) = middle(best / h, best % h);
    Vec2::new(x as f64, y as f64)
}

/// The squared distance from each cell to the nearest marked one, in cells. Cells of
/// a grid without marks are all equally far.
fn squared_distances(marked: &[bool], w: usize, h: usize) -> Vec<i64> {
    let far = ((w + h) * (w + h)) as i64;
    // Along each column first, then across the columns.
    let mut column = vec![far; w * h];
    for x in 0..w {
        let cells = &marked[x * h..(x + 1) * h];
        let mut last: Option<usize> = None;
        for y in 0..h {
            if cells[y] {
                last = Some(y);
            }
            if let Some(last) = last {
                column[x * h + y] = ((y - last) * (y - last)) as i64;
            }
        }
        let mut next: Option<usize> = None;
        for y in (0..h).rev() {
            if cells[y] {
                next = Some(y);
            }
            if let Some(next) = next {
                column[x * h + y] = column[x * h + y].min(((next - y) * (next - y)) as i64);
            }
        }
    }
    let mut result = vec![far; w * h];
    for x in 0..w {
        for y in 0..h {
            let mut best = column[x * h + y];
            for step in 1..w {
                let across = (step * step) as i64;
                if across >= best {
                    break;
                }
                if x >= step {
                    best = best.min(column[(x - step) * h + y] + across);
                }
                if x + step < w {
                    best = best.min(column[(x + step) * h + y] + across);
                }
            }
            result[x * h + y] = best;
        }
    }
    result
}

/// The objectives' points, kept as the territory decides who holds their cities.
#[derive(Clone, Debug, Default)]
pub struct Score {
    pub cities: Vec<usize>,
    pub target: Option<u32>,
    /// Each objective's holder, or `NEUTRAL`, since frame `since`.
    pub holders: Vec<usize>,
    pub since: u32,
    /// Each side's points at frame `since`.
    pub before: Vec<u32>,
    frame: u32,
    pub winner: Option<usize>,
}

impl Score {
    pub fn new(cities: Vec<usize>, target: Option<u32>, city_colors: &[usize], sides: usize) -> Score {
        let holders = cities.iter().map(|&city| city_colors[city]).collect();
        Score { cities, target, holders, since: 0, before: vec![0; sides], frame: 0, winner: None }
    }

    /// Each side's points now.
    pub fn points(&self) -> Vec<u32> {
        (0..self.before.len()).map(|side| self.before[side] + self.holders.iter().filter(|&&holder| holder == side).count() as u32 * (self.frame - self.since)).collect()
    }

    /// Counts a frame that ends with these city colors.
    pub fn advance(&mut self, city_colors: &[usize]) {
        if self.cities.is_empty() {
            return;
        }
        if self.cities.iter().zip(&self.holders).any(|(&city, &holder)| city_colors[city] != holder) {
            self.before = self.points();
            self.since = self.frame;
            for (holder, &city) in self.holders.iter_mut().zip(&self.cities) {
                *holder = city_colors[city];
            }
        }
        self.frame += 1;
        if let (None, Some(target)) = (self.winner, self.target) {
            self.winner = self.points().iter().position(|&points| points >= target);
        }
    }
}
