// The hidden setup that opens a match in the TABS mode. For its first seconds (30
// unless the host chose otherwise) the simulation waits: each side moves its units and cities anywhere on its
// own ground (the territory it holds at the start), and sees nothing of the other
// sides. Moves travel as turn commands, `place: [[kind, index, x, y], ...]` (kind 0 a
// unit by id, 1 a city by index), and every page applies them to the same layout
// with the same checks, so all pages end with the same map. The match then starts
// from its first frame on that map, which the saved replay records.

/** The setup's lengths a host can choose, in seconds, and the room's turns a second. */
export const SETUP_SECONDS = [15, 30, 45, 60, 90, 120];
export const DEFAULT_SECONDS = 30;
export const TURNS_A_SECOND = 2;
export const UNIT = 0;
export const CITY = 1;


// The engine's terrain grid (see readTerrain in orders.js).
const WATER = 1,
  MOUNTAIN = 3;

/** The engine's territory grid (`live_regions`): 10-pixel cells, x-major, each the
 * side that holds it, and for each side the outlines of the ground not its own. */
export function readRegions(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    width = view.getUint32(0, true),
    height = view.getUint32(4, true);
  return {
    width,
    height,
    grid: bytes.slice(8, 8 + width * height),
    outlines: JSON.parse(new TextDecoder().decode(bytes.subarray(8 + width * height))),
  };
}

/** The side that holds a map point at the start, or -1. */
export function regionAt(regions, [x, y]) {
  const cx = Math.floor(x / 10),
    cy = Math.floor(y / 10);
  if (!(cx >= 0 && cy >= 0 && cx < regions.width && cy < regions.height)) return -1;
  return regions.grid[cx * regions.height + cy];
}

/** The fog over the ground a side does not hold, for the setup's view: as the
 * engine's fog of war (live_fog), without its shrinking. */
export function setupFog(regions, side) {
  const grid = new Uint8Array(regions.grid.length);
  for (let i = 0; i < grid.length; i++) grid[i] = regions.grid[i] !== side ? 1 : 0;
  return { width: regions.width, height: regions.height, grid, outlines: regions.outlines[side] ?? [] };
}

/** The pieces a replay's map lets the sides move: its units in the engine's order
 * (each side's infantry, then its tanks), and its cities with the side holding them. */
export function setupLayout(root, regions) {
  const map = root.map,
    units = [];
  for (let side = 0; side < map.infantry.length; side++)
    for (const list of ["infantry", "tanks"])
      (map[list]?.[side] || []).forEach((position, at) => units.push({ id: units.length, side, list, at, position: [...position] }));
  const cities = (map.cities || []).map((position, index) => ({ index, side: regionAt(regions, position), position: [...position] }));
  return { units, cities };
}

/** Whether a piece of `side` may stand at `point`: on the map, on the side's own
 * ground, and not in water or on a mountain. */
export function canPlace(regions, terrain, side, point) {
  const [x, y] = point;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (regionAt(regions, point) !== side) return false;
  if (terrain) {
    const cx = Math.floor(x / terrain.step),
      cy = Math.floor(y / terrain.step),
      cell = terrain.cells[cy * terrain.width + cx];
    if (cell === WATER || cell === MOUNTAIN) return false;
  }
  return true;
}

/** The closest two units, or two cities, may stand to each other, in map pixels: for
 * units, 1.05 times their size on the battlefield (24 pixels). */
export const UNIT_GAP = 24 * 1.05;
export const CITY_GAP = 30;
const gapOf = (kind) => (kind === CITY ? CITY_GAP : UNIT_GAP);
const piecesOf = (layout, kind) => (kind === CITY ? layout.cities : layout.units);
const keyOf = (kind, index) => (kind === CITY ? `c${index}` : index);

/** Whether `point` keeps its distance from every piece of its kind in `positions`
 * (key → position), leaving out the piece itself. */
function clear(positions, kind, key, point) {
  const gap = gapOf(kind) ** 2;
  for (const [other, position] of positions)
    if (other !== key && typeof other === typeof key && (point[0] - position[0]) ** 2 + (point[1] - position[1]) ** 2 < gap) return false;
  return true;
}

/** Where every piece of the layout stands, key → position. */
export function standing(layout) {
  const positions = new Map();
  for (const unit of layout.units) positions.set(unit.id, unit.position);
  for (const city of layout.cities) positions.set(`c${city.index}`, city.position);
  return positions;
}

/** Applies one side's moves from a turn. Moves of another side's pieces, to ground
 * the side does not hold, or onto another piece (as the pieces stand once the turn's
 * moves are made) are refused on every page alike. The moves of a turn are made
 * together, so a group can move into its own old places. */
export function applyPlacements(layout, side, place, regions, terrain) {
  const moves = [];
  for (const move of Array.isArray(place) ? place : []) {
    if (!Array.isArray(move) || move.length !== 4) continue;
    const [kind, index, x, y] = move,
      piece = piecesOf(layout, kind)?.[index],
      point = [Math.trunc(x), Math.trunc(y)];
    if ((kind !== UNIT && kind !== CITY) || !piece || piece.side !== side || !canPlace(regions, terrain, side, point)) continue;
    moves.push({ kind, piece, key: keyOf(kind, index), point });
  }
  // The pieces that stay, then each move in order against those and the moves before.
  const moving = new Set(moves.map((move) => move.key)),
    positions = new Map([...standing(layout)].filter(([key]) => !moving.has(key))),
    accepted = [];
  for (const move of moves)
    if (clear(positions, move.kind, move.key, move.point)) {
      positions.set(move.key, move.point);
      accepted.push(move);
    }
  // A refused piece stays where it was, and a move onto that place is refused too.
  const refused = moves.filter((move) => !accepted.includes(move));
  for (const move of accepted) {
    if (refused.some((other) => other.kind === move.kind && (move.point[0] - other.piece.position[0]) ** 2 + (move.point[1] - other.piece.position[1]) ** 2 < gapOf(move.kind) ** 2)) continue;
    move.piece.position = move.point;
  }
}

/** Where pieces asked to go (`wanted`, key → [kind, point]) can stand: each on this
 * side's ground and clear of the others, at its wish or the nearest place that is, in
 * the order given; null for a piece with no such place within 60 pixels. `positions`
 * is where the pieces stand now (see standing), those moving included. */
export function settle(wanted, positions, regions, terrain, side) {
  const taken = new Map([...positions].filter(([key]) => !wanted.has(key))),
    placed = new Map();
  for (const [key, [kind, point]] of wanted) {
    let found = null;
    for (let radius = 0; radius <= 60 && !found; radius += 3) {
      const steps = radius ? Math.ceil((2 * Math.PI * radius) / 3) : 1;
      for (let i = 0; i < steps && !found; i++) {
        const angle = (i / steps) * 2 * Math.PI,
          spot = [Math.trunc(point[0] + radius * Math.cos(angle)), Math.trunc(point[1] + radius * Math.sin(angle))];
        if (canPlace(regions, terrain, side, spot) && clear(taken, kind, key, spot)) found = spot;
      }
    }
    placed.set(key, found);
    if (found) taken.set(key, found);
  }
  return placed;
}

/** `count` places packed around a point, nearest first: a clump, as Alt+click
 * gathers units in the game. */
export function clump(center, count) {
  // A whole pixel more than the gap, so places rounded to whole pixels keep it.
  const spots = [],
    step = Math.ceil(UNIT_GAP) + 1;
  for (let ring = 0; spots.length < count; ring++) {
    if (!ring) {
      spots.push([...center]);
      continue;
    }
    // A hexagonal ring: six sides of `ring` places each.
    for (let corner = 0; corner < 6; corner++)
      for (let k = 0; k < ring; k++) {
        const a = (corner * Math.PI) / 3,
          b = ((corner + 1) * Math.PI) / 3,
          t = k / ring;
        spots.push([center[0] + step * ring * ((1 - t) * Math.cos(a) + t * Math.cos(b)), center[1] + step * ring * ((1 - t) * Math.sin(a) + t * Math.sin(b))]);
      }
  }
  return spots.slice(0, count);
}

/** The replay's root with every piece where the setup left it. */
export function placedRoot(root, layout) {
  const placed = structuredClone(root);
  for (const unit of layout.units) placed.map[unit.list][unit.side][unit.at] = [...unit.position];
  for (const city of layout.cities) placed.map.cities[city.index] = [...city.position];
  return placed;
}

/** A frame for the setup's view: only `side`'s units and cities (every side's for a
 * watcher, whose side is null), where the layout and this page's own moves (`moved`,
 * id or "c" + index → position) put them. */
export function setupState(state, layout, side, moved) {
  const unitAt = (unit) => moved.get(unit.id) ?? unit.position,
    cityAt = (city) => moved.get(`c${city.index}`) ?? city.position;
  const dots = state.dots
    .filter((dot) => (side === null || dot.color === side) && layout.units[dot.id])
    .map((dot) => ({ ...dot, position: unitAt(layout.units[dot.id]), path: [] }));
  const shown = (city) => city && (side === null || city.side === side),
    cities = layout.cities.filter(shown);
  return {
    ...state,
    dots,
    core: {
      ...state.core,
      dead_dots: [],
      cities: cities.map((city) => ({ ...(state.core.cities?.[city.index] || {}), index: city.index, position: cityAt(city) })),
      capitals: (state.core.capitals || [])
        .filter((capital) => shown(layout.cities[capital.city_index]))
        .map((capital) => ({ ...capital, position: cityAt(layout.cities[capital.city_index]) })),
      city_positions: layout.cities.map(cityAt),
    },
  };
}
