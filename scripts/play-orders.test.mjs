// The order rules of src/play/orders.js, which follow the orders recorded in the
// game's 1.4.1 replays.
import assert from "node:assert/strict";
import test from "node:test";
import { assign, clickOrders, extendGesture, findBridges, gatherOrders, formationOrders, inside, isLoop, overBridges, routeOrders, routeTo, spread, stopOrders } from "../src/play/orders.js";

test("a drawn route gains a waypoint every 24 pixels", () => {
  const gesture = [[0, 0]];
  for (let x = 1; x <= 100; x++) extendGesture(gesture, [x, 0]);
  assert.deepEqual(gesture, [[0, 0], [24, 0], [48, 0], [72, 0], [96, 0]]);
});

test("a group follows a route moved by each unit's offset from the drag's start", () => {
  const orders = routeOrders(
    [
      { id: 3, position: [100.6, 200.2] },
      { id: 4, position: [130, 210] },
    ],
    [[100, 200], [100, 245], [140, 280]],
  );
  assert.deepEqual(orders.get(3), [[100, 200], [100, 245], [140, 280]]);
  assert.deepEqual(orders.get(4), [[130, 210], [130, 255], [170, 290]]);
});

test("a click moves a group by the click's offset from its centre", () => {
  const orders = clickOrders(
    [
      { id: 1, position: [300, 440] },
      { id: 2, position: [270, 474] },
    ],
    [316, 440],
  );
  assert.deepEqual(orders.get(1), [[300, 440], [331, 423]]);
  assert.deepEqual(orders.get(2), [[270, 474], [301, 457]]);
});

test("Alt+click gathers every selected unit on the clicked point", () => {
  const orders = gatherOrders(
    [
      { id: 1, position: [300, 440] },
      { id: 2, position: [270, 474] },
    ],
    [316.7, 440.2],
  );
  assert.deepEqual(orders.get(1), [[300, 440], [316, 440]]);
  assert.deepEqual(orders.get(2), [[270, 474], [316, 440]]);
});

test("a formation spreads units evenly along the line, ends included", () => {
  assert.deepEqual(spread([[0, 0], [90, 0]], 4), [[0, 0], [30, 0], [60, 0], [90, 0]]);
  assert.deepEqual(spread([[0, 0], [50, 0], [50, 50]], 3), [[0, 0], [50, 0], [50, 50]]);
  assert.deepEqual(spread([[0, 0], [10, 0]], 1), [[5, 0]]);
});

test("formation slots go to units by the smallest total distance", () => {
  const units = [
    { id: 13, position: [450, 323] },
    { id: 14, position: [1067, 556] },
    { id: 15, position: [517, 373] },
    { id: 16, position: [890, 471] },
  ];
  const orders = formationOrders(units, [[631, 350], [831, 350]]);
  assert.deepEqual([...orders].map(([id, path]) => [id, path[1]]), [
    [13, [631, 350]],
    [14, [831, 350]],
    [15, [697, 350]],
    [16, [764, 350]],
  ]);
});

test("the assignment is optimal", () => {
  const permutations = (items) => (items.length < 2 ? [items] : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest])));
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 100;
  for (let round = 0; round < 50; round++) {
    const n = 1 + (round % 6),
      cost = Array.from({ length: n }, () => Array.from({ length: n }, random)),
      total = (columns) => columns.reduce((sum, column, row) => sum + cost[row][column], 0),
      best = Math.min(...permutations([...Array(n).keys()]).map(total));
    assert.ok(Math.abs(total(assign(cost)) - best) < 1e-9);
  }
});

test("stopping sends an empty order", () => {
  assert.deepEqual([...stopOrders([{ id: 5, position: [1, 2] }])], [[5, []]]);
});

test("a loop that comes back to its start selects what it surrounds", () => {
  const circle = Array.from({ length: 41 }, (_, k) => [100 + 50 * Math.cos((k / 40) * 2 * Math.PI), 100 + 50 * Math.sin((k / 40) * 2 * Math.PI)]);
  assert.ok(isLoop(circle));
  assert.ok(inside([100, 100], circle));
  assert.ok(!inside([200, 100], circle));
  assert.ok(!isLoop([[0, 0], [50, 0], [100, 0], [150, 0]]));
});

test("a route ends where the pointer is, between waypoints too", () => {
  assert.deepEqual(routeTo([[0, 0], [24, 0]], [30, 5]), [[0, 0], [24, 0], [30, 5]]);
  assert.deepEqual(routeTo([[0, 0], [24, 0]], [24.4, 0]), [[0, 0], [24, 0]]);
  const gesture = [[0, 0]];
  for (let x = 1; x <= 20; x++) extendGesture(gesture, [x, 0], 6);
  assert.deepEqual(gesture, [[0, 0], [6, 0], [12, 0], [18, 0]]);
});

test("a route keeps its end at the pointer when the unit moved while it was drawn", () => {
  // The drag began 4 pixels off the unit; the unit has since walked 30 pixels.
  const anchors = new Map([[7, [100, 100]]]);
  const orders = routeOrders([{ id: 7, position: [130, 100] }], [[104, 102], [150, 160], [200, 220]], false, { anchors, pivot: [100, 100] });
  assert.deepEqual(orders.get(7), [[130, 100], [150, 160], [200, 220]]);
});

test("a group keeps its shape about the unit the drag began on, or its centre", () => {
  const anchors = new Map([[1, [100, 100]], [2, [120, 100]]]);
  const units = [{ id: 1, position: [110, 100] }, { id: 2, position: [130, 100] }];
  const fromUnit = routeOrders(units, [[101, 99], [300, 300]], false, { anchors, pivot: [100, 100] });
  assert.deepEqual(fromUnit.get(1).at(-1), [300, 300]);
  assert.deepEqual(fromUnit.get(2).at(-1), [320, 300]);
  const fromGround = routeOrders(units, [[0, 0], [300, 300]], false, { anchors });
  assert.deepEqual(fromGround.get(1).at(-1), [290, 300]);
  assert.deepEqual(fromGround.get(2).at(-1), [310, 300]);
});

// A 200x200 map in 2-pixel cells: a river from x = 90 to 110, and a bridge over it
// at y = 50 to 64.
function riverMap() {
  const step = 2, width = 100, height = 100, cells = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [px, py] = [(x + 0.5) * step, (y + 0.5) * step];
      if (px >= 90 && px < 110) cells[y * width + x] = py >= 50 && py < 64 ? 2 : 1;
    }
  const terrain = { step, width, height, cells };
  terrain.bridges = findBridges(terrain);
  return terrain;
}

test("bridges are found end to end, reaching the land on both banks", () => {
  const [bridge] = riverMap().bridges;
  const xs = bridge.map(([x]) => x).sort((a, b) => a - b);
  assert.ok(xs[0] < 90 && xs[0] > 80 && xs[1] > 110 && xs[1] < 120, `bridge ends ${JSON.stringify(bridge)}`);
  assert.ok(bridge.every(([, y]) => Math.abs(y - 57) < 1));
});

test("a route crossing water near a bridge goes over the bridge", () => {
  const terrain = riverMap();
  const route = overBridges([[40, 100], [160, 100]], terrain);
  assert.equal(route.length, 4);
  assert.deepEqual(route[0], [40, 100]);
  assert.deepEqual(route.at(-1), [160, 100]);
  assert.ok(route[1][0] < 90 && route[2][0] > 110 && Math.abs(route[1][1] - 57) < 1, JSON.stringify(route));
});

test("a crossing far from any bridge, or a route into the water, stays as drawn", () => {
  const terrain = riverMap();
  assert.deepEqual(overBridges([[40, 190], [160, 190]], terrain), [[40, 190], [160, 190]]);
  assert.deepEqual(overBridges([[40, 100], [100, 100]], terrain), [[40, 100], [100, 100]]);
  assert.deepEqual(overBridges([[100, 100], [160, 100]], terrain), [[100, 100], [160, 100]]);
});

test("every unit of a group crosses by the bridge, and the route after it is kept", () => {
  const terrain = riverMap();
  const anchors = new Map([[1, [40, 100]], [2, [40, 120]]]);
  const orders = routeOrders([{ id: 1, position: [40, 100] }, { id: 2, position: [40, 120] }], [[40, 100], [160, 100], [170, 150]], false, { anchors, pivot: [40, 100], terrain });
  for (const [, points] of orders) {
    assert.ok(points.some(([x, y]) => x > 110 && x < 120 && Math.abs(y - 57) < 2), JSON.stringify(points));
  }
  assert.deepEqual(orders.get(1).at(-1), [170, 150]);
  assert.deepEqual(orders.get(2).at(-1), [170, 170]);
});

test("on a big map a group shares one route, ending at the pointer for the pivot", () => {
  const anchors = new Map([[1, [100, 100]], [2, [120, 100]]]);
  const units = [{ id: 1, position: [110, 104] }, { id: 2, position: [130, 104] }];
  const orders = routeOrders(units, [[101, 99], [300, 300]], true, { anchors, pivot: [100, 100] });
  assert.deepEqual(orders.get(1), [[110, 104], [300, 300]]);
  assert.deepEqual(orders.get(2), [[130, 104], [320, 300]]);
});
