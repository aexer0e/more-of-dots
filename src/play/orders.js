// How the game turns mouse gestures into orders. The game's own interface code was
// not available; these rules are read from the orders recorded in 1.4.1 replays
// (the published tournament replays):
// - An order is the unit's position followed by its waypoints, in whole pixels.
//   An empty order stops the unit.
// - A drawn route gains a waypoint each time the pointer is 24 pixels from the
//   previous one. Every selected unit follows the route moved by its own offset
//   from the point where the drag began, so a group keeps its shape.
// - A click sends each selected unit by the click's offset from the group's
//   centre, so the group keeps its shape there too.
// - Alt+click sends every selected unit to the clicked point.
// - A formation (Ctrl-drag) spreads the units evenly along the drawn line, ends
//   included, and gives each slot to a unit so that the total distance the units
//   walk is as small as possible.

export const WAYPOINT_SPACING = 24;
// A unit is under the pointer within this distance of its centre.
export const PICK_RADIUS = 15;

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const whole = (point) => [Math.trunc(point[0]), Math.trunc(point[1])];

/** Adds the pointer's position to a gesture when it is far enough from the last
 * waypoint: `spacing` map pixels, 24 as in the game unless the view is zoomed in. */
export function extendGesture(gesture, point, spacing = WAYPOINT_SPACING) {
  if (distance(gesture.at(-1), point) >= spacing) gesture.push(point);
}

/** A drawn route that ends where the pointer is: its waypoints, and the pointer's
 * position when it is not on the last waypoint. */
export function routeTo(points, end) {
  return distance(points.at(-1), end) >= 1 ? [...points, end] : points;
}

/** Orders for units following a drawn route; `route[0]` is where the drag began.
 * Each unit follows the route moved by its offset from the group's pivot, taken where
 * the units stood when the drag began (`anchors`, id → position): the unit the drag
 * began on, or else the group's centre. Units moving while the route is drawn so
 * keep its end under the pointer. Without anchors, as in the game, each unit's
 * offset is its current position's from the drag's start.
 * With `shared` (the big maps) every unit's waypoints are its whole position plus the
 * same whole offsets, at most a pixel from the game's rounding, so that a big group
 * travels as one route and a list of units (see packOrders). `terrain` (readTerrain)
 * moves each unit's crossings of water onto a bridge nearby (see overBridges). */
export function routeOrders(units, route, shared = false, { anchors = null, pivot = null, terrain = null } = {}) {
  const orders = new Map();
  if (!units.length) return orders;
  const start = (unit) => anchors?.get(unit.id) ?? unit.position;
  const centre = pivot ?? (anchors ? centroid(units.map(start)) : route[0]);
  if (shared) {
    // One route for the whole group, the pivot's (with its crossings over bridges),
    // as whole offsets from the pivot that every unit adds to where it stood.
    const path = terrain ? overBridges([centre, ...route.slice(1)], terrain) : route;
    const offsets = path.slice(1).map(([x, y]) => whole([x - centre[0], y - centre[1]]));
    for (const unit of units) {
      const [sx, sy] = whole(unit.position);
      const [ax, ay] = whole(start(unit));
      orders.set(unit.id, [[sx, sy], ...offsets.map(([dx, dy]) => [ax + dx, ay + dy])]);
    }
    return orders;
  }
  for (const unit of units) {
    const [ax, ay] = start(unit);
    const [dx, dy] = anchors ? [ax - centre[0], ay - centre[1]] : [ax - route[0][0], ay - route[0][1]];
    let path = route.slice(1).map(([x, y]) => [x + dx, y + dy]);
    if (terrain) path = overBridges([unit.position, ...path], terrain).slice(1);
    orders.set(unit.id, [whole(unit.position), ...path.map(whole)]);
  }
  return orders;
}

const centroid = (points) => [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];

// Bridges -------------------------------------------------------------------------

/** A crossing of water this close to a bridge, in map pixels, goes over the bridge. */
export const BRIDGE_SNAP = 64;
const LAND = 0,
  WATER = 1,
  BRIDGE = 2;

/** The engine's terrain grid (`live_terrain`): its cell size, width and height, then a
 * byte a cell, row-major: 0 land, 1 water, 2 bridge. Adds the bridges found in it. */
export function readTerrain(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    step = view.getUint32(0, true),
    width = view.getUint32(4, true),
    height = view.getUint32(8, true),
    cells = bytes.subarray(12, 12 + width * height);
  const terrain = { step, width, height, cells };
  terrain.bridges = findBridges(terrain);
  return terrain;
}

/** The terrain at a map point (land outside the map). */
export function terrainAt(terrain, [x, y]) {
  const cx = Math.floor(x / terrain.step),
    cy = Math.floor(y / terrain.step);
  if (cx < 0 || cy < 0 || cx >= terrain.width || cy >= terrain.height) return LAND;
  return terrain.cells[cy * terrain.width + cx];
}

/** Each bridge as its two ends on the banks, `[[x, y], [x, y]]`: a connected patch of
 * bridge cells, measured along its longest direction and carried on to the land. */
export function findBridges(terrain) {
  const { step, width, height, cells } = terrain,
    seen = new Uint8Array(width * height),
    bridges = [];
  for (let start = 0; start < cells.length; start++) {
    if (cells[start] !== BRIDGE || seen[start]) continue;
    const patch = [start];
    seen[start] = 1;
    for (let i = 0; i < patch.length; i++) {
      const at = patch[i],
        x = at % width,
        y = (at - x) / width;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const next = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || seen[next] || cells[next] !== BRIDGE) continue;
        seen[next] = 1;
        patch.push(next);
      }
    }
    const points = patch.map((at) => [((at % width) + 0.5) * step, (Math.floor(at / width) + 0.5) * step]);
    const [mx, my] = centroid(points);
    // The longest direction of the patch (its principal axis).
    let sxx = 0,
      syy = 0,
      sxy = 0;
    for (const [x, y] of points) (sxx += (x - mx) ** 2), (syy += (y - my) ** 2), (sxy += (x - mx) * (y - my));
    const angle = Math.atan2(2 * sxy, sxx - syy) / 2,
      axis = [Math.cos(angle), Math.sin(angle)];
    let low = Infinity,
      high = -Infinity;
    for (const [x, y] of points) {
      const along = (x - mx) * axis[0] + (y - my) * axis[1];
      (low = Math.min(low, along)), (high = Math.max(high, along));
    }
    if (high - low < step * 3) continue;
    // Each end goes on until it reaches land, so a unit there stands on the bank.
    const end = (along, sign) => {
      for (let more = 0; more <= 24; more += step) {
        const point = [mx + axis[0] * (along + sign * more), my + axis[1] * (along + sign * more)];
        if (terrainAt(terrain, point) === LAND) return [mx + axis[0] * (along + sign * (more + 4)), my + axis[1] * (along + sign * (more + 4))];
      }
      return [mx + axis[0] * along, my + axis[1] * along];
    };
    bridges.push([end(low, -1), end(high, 1)]);
  }
  return bridges;
}

/** Whether a straight leg keeps out of water (bridges count as dry). */
function dry(terrain, a, b) {
  const length = distance(a, b),
    count = Math.max(1, Math.ceil(length / (terrain.step / 2)));
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    if (terrainAt(terrain, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) === WATER) return false;
  }
  return true;
}

const toSegment = ([px, py], [ax, ay], [bx, by]) => {
  const dx = bx - ax,
    dy = by - ay,
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
};

/** A route whose crossings of water go over a bridge when one is within BRIDGE_SNAP
 * of the crossing: the route walks to the bridge's near end, crosses it, and goes on
 * from its far end. A route that starts or ends in water (a ship, or a unit sent
 * into the water on purpose) keeps that part, and a crossing no bridge is near
 * stays as drawn. */
export function overBridges(route, terrain) {
  if (!terrain?.bridges?.length || route.length < 2) return route;
  const spacing = terrain.step / 2;
  // Walk the route in short steps, noting where it enters the water and where it
  // comes out again.
  let previous = null,
    entry = null;
  for (let leg = 0; leg + 1 < route.length; leg++) {
    const [a, b] = [route[leg], route[leg + 1]],
      count = Math.max(1, Math.ceil(distance(a, b) / spacing));
    for (let i = leg ? 1 : 0; i <= count; i++) {
      const t = i / count,
        point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
        wet = terrainAt(terrain, point) === WATER;
      if (!entry && wet) {
        // Starting in water: the unit is a ship, and its route is left alone.
        if (!previous) return route;
        entry = { leg, at: previous, samples: [point] };
      } else if (entry && wet) entry.samples.push(point);
      else if (entry) {
        const after = route.slice(leg + 1),
          crossing = snapCrossing(route.slice(0, entry.leg + 1), entry, point, after, terrain);
        if (crossing) return [...crossing.before, ...overBridges(crossing.rest, terrain).slice(1)];
        // No bridge near: this crossing stays as drawn, and the walk goes on.
        entry = null;
      }
      previous = point;
    }
  }
  return route;
}

/** The bridge for one crossing of water, or null: `before` is the route up to and
 * over the bridge, and `rest` the route on from the bridge's far end. */
function snapCrossing(prefix, entry, exit, after, terrain) {
  const middle = entry.samples[Math.floor(entry.samples.length / 2)];
  let best = null;
  for (const bridge of terrain.bridges) {
    const gap = toSegment(middle, bridge[0], bridge[1]);
    if (gap <= BRIDGE_SNAP && (!best || gap < best.gap)) best = { gap, bridge };
  }
  if (!best) return null;
  let [near, far] = best.bridge;
  if (distance(entry.at, near) + distance(exit, far) > distance(entry.at, far) + distance(exit, near)) [near, far] = [far, near];
  // Straight to the bridge and on to the next waypoint, or else by the banks where
  // the drawn route met the water.
  if (dry(terrain, prefix.at(-1), near) && dry(terrain, far, after[0])) return { before: [...prefix, near, far], rest: [far, ...after] };
  if (dry(terrain, entry.at, near) && dry(terrain, far, exit)) return { before: [...prefix, entry.at, near, far], rest: [far, exit, ...after] };
  return null;
}

/** Orders for units sent to a clicked point, keeping the group's shape (with `shared`,
 * the same whole offset for every unit, as in routeOrders). */
export function clickOrders(units, target, shared = false) {
  const orders = new Map();
  if (!units.length) return orders;
  const cx = units.reduce((sum, unit) => sum + unit.position[0], 0) / units.length,
    cy = units.reduce((sum, unit) => sum + unit.position[1], 0) / units.length;
  const [dx, dy] = whole([target[0] - cx, target[1] - cy]);
  for (const unit of units) {
    if (shared) {
      const [sx, sy] = whole(unit.position);
      orders.set(unit.id, [[sx, sy], [sx + dx, sy + dy]]);
    } else orders.set(unit.id, [whole(unit.position), whole([target[0] + unit.position[0] - cx, target[1] + unit.position[1] - cy])]);
  }
  return orders;
}

/** Orders that gather units on one point (Alt+click). */
export function gatherOrders(units, target) {
  return new Map(units.map((unit) => [unit.id, [whole(unit.position), whole(target)]]));
}

/** `count` points spread evenly along a polyline by length, ends included. */
export function spread(line, count) {
  if (!count || !line.length) return [];
  if (line.length === 1) return Array.from({ length: count }, () => [...line[0]]);
  const lengths = [0];
  for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + distance(line[i - 1], line[i]));
  const total = lengths.at(-1);
  return Array.from({ length: count }, (_, n) => {
    const at = count === 1 ? total / 2 : (total * n) / (count - 1);
    let i = 1;
    while (i < lengths.length - 1 && lengths[i] < at) i++;
    const span = lengths[i] - lengths[i - 1],
      t = span ? (at - lengths[i - 1]) / span : 0;
    return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
  });
}

/** The assignment of rows to columns with the smallest total cost (Hungarian method). */
export function assign(cost) {
  const n = cost.length,
    u = new Float64Array(n + 1),
    v = new Float64Array(n + 1),
    p = new Int32Array(n + 1),
    way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(n + 1).fill(Infinity),
      used = new Uint8Array(n + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = Infinity,
        j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const current = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (current < minv[j]) (minv[j] = current), (way[j] = j0);
        if (minv[j] < delta) (delta = minv[j]), (j1 = j);
      }
      for (let j = 0; j <= n; j++)
        if (used[j]) (u[p[j]] += delta), (v[j] -= delta);
        else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const columns = new Array(n);
  for (let j = 1; j <= n; j++) if (p[j]) columns[p[j] - 1] = j - 1;
  return columns;
}

/** The most units a formation assigns exactly. */
const MOST_ASSIGNED = 150;

/** Orders for units spread along a formation line. */
export function formationOrders(units, line) {
  const orders = new Map(),
    slots = spread(line, units.length);
  if (!slots.length) return orders;
  if (units.length > MOST_ASSIGNED) {
    // The exact assignment takes time with the cube of the units (the big maps have
    // thousands), so many units take the slots in their order along the line's
    // direction, which is close to the shortest total for a line.
    const [first, last] = [line[0], line.at(-1)],
      along = [last[0] - first[0], last[1] - first[1]],
      key = (p) => (p[0] - first[0]) * along[0] + (p[1] - first[1]) * along[1];
    [...units].sort((a, b) => key(a.position) - key(b.position) || a.id - b.id)
      .forEach((unit, i) => orders.set(unit.id, [whole(unit.position), whole(slots[i])]));
    return orders;
  }
  const columns = assign(units.map((unit) => slots.map((slot) => distance(unit.position, slot))));
  units.forEach((unit, row) => orders.set(unit.id, [whole(unit.position), whole(slots[columns[row]])]));
  return orders;
}

/** The fewest units that make a group worth sending as one (see packOrders). */
const GROUP_SIZE = 4;

/** Orders for the room, as `{ orders, groups }`: units whose waypoints are their start
 * plus the same offsets, or who go to the same waypoints, travel as one group with the
 * route once and each unit's id and start, `{ r: [dx, dy, ...] or a: [x, y, ...],
 * u: [id, x, y, ...] }`; the rest stay `[id, points]`. A thousand units' route fits in a
 * message a fraction of the size. unpackGroups gives the orders back. */
export function packOrders(orders) {
  const relative = new Map(),
    absolute = new Map(),
    plain = [];
  for (const [id, points] of orders) {
    if (points.length < 2) {
      plain.push([id, points]);
      continue;
    }
    const [sx, sy] = points[0],
      key = points.slice(1).map(([x, y]) => `${x - sx},${y - sy}`).join(";");
    if (!relative.has(key)) relative.set(key, []);
    relative.get(key).push([id, points]);
  }
  const groups = [];
  for (const members of relative.values()) {
    if (members.length >= GROUP_SIZE) {
      const [sx, sy] = members[0][1][0];
      groups.push({ r: members[0][1].slice(1).flatMap(([x, y]) => [x - sx, y - sy]), u: members.flatMap(([id, points]) => [id, ...points[0]]) });
      continue;
    }
    for (const [id, points] of members) {
      const key = points.slice(1).join(";");
      if (!absolute.has(key)) absolute.set(key, []);
      absolute.get(key).push([id, points]);
    }
  }
  for (const members of absolute.values()) {
    if (members.length >= GROUP_SIZE) groups.push({ a: members[0][1].slice(1).flat(), u: members.flatMap(([id, points]) => [id, ...points[0]]) });
    else plain.push(...members);
  }
  return { orders: plain, groups };
}

/** The orders of packed groups, `[id, points]` each (see packOrders). */
export function unpackGroups(groups) {
  const orders = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    const units = Array.isArray(group?.u) ? group.u : [],
      route = Array.isArray(group?.r) ? group.r : Array.isArray(group?.a) ? group.a : [],
      relative = Array.isArray(group?.r);
    for (let i = 0; i + 2 < units.length; i += 3) {
      const [id, sx, sy] = [units[i], units[i + 1], units[i + 2]],
        points = [[sx, sy]];
      for (let k = 0; k + 1 < route.length; k += 2) points.push(relative ? [sx + route[k], sy + route[k + 1]] : [route[k], route[k + 1]]);
      orders.push([id, points]);
    }
  }
  return orders;
}

/** Orders that stop units where they stand. */
export function stopOrders(units) {
  return new Map(units.map((unit) => [unit.id, []]));
}

/** Whether a point lies inside a closed polygon (even-odd rule). */
export function inside(point, polygon) {
  let crossing = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (a[1] > point[1] !== b[1] > point[1] && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) crossing = !crossing;
  }
  return crossing;
}

/** Whether a drawn gesture closes into a loop: its end comes back near its start. */
export function isLoop(points) {
  if (points.length < 3) return false;
  let length = 0;
  for (let i = 1; i < points.length; i++) length += distance(points[i - 1], points[i]);
  return length > 60 && distance(points[0], points.at(-1)) < Math.max(48, length * 0.25);
}
