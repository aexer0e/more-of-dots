// The Hidden setup's rules (src/play/setup.js): every page applies the same moves to
// the same layout, so the checks must give the same answer everywhere.
import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync, gunzipSync } from "node:zlib";
import { mapReplay } from "../src/play/catalog.js";
import { matchReplay, replayRoot } from "../src/play/replay-file.js";
import { needsEventRefresh, recordsEvents, replayEnd, replayFrames } from "../src/shared/replay-events.js";
import { CITY, UNIT, UNIT_GAP, applyPlacements, canPlace, clump, placedRoot, regionAt, settle, setupLayout, setupState, standing } from "../src/play/setup.js";

// A 200x100 map in 10-pixel cells: side 0 holds x < 100, side 1 the rest.
const regions = (() => {
  const width = 20, height = 10, grid = new Uint8Array(width * height);
  for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) grid[x * height + y] = x < 10 ? 0 : 1;
  return { width, height, grid, outlines: [[], []] };
})();
// Water in the 2-pixel cells x 40..50, y 0..20.
const terrain = (() => {
  const step = 2, width = 100, height = 50, cells = new Uint8Array(width * height);
  for (let y = 0; y < 10; y++) for (let x = 20; x < 25; x++) cells[y * width + x] = 1;
  return { step, width, height, cells };
})();
const root = () => ({
  version: "1.4.1",
  map: { path: "assets/fahero_maps/map1.png", infantry: [[[20, 50], [50, 50]], [[170, 50]]], tanks: [[[80, 20]], []], cities: [[50, 80], [150, 80]], capitals: [0, 1] },
});

test("setup and continued games keep the supply rules of the original recording", async () => {
  const recorded = 1797247561;
  const packed = (version, time) => {
    const bytes = gzipSync(JSON.stringify({ ...root(), version, recorded: time }));
    bytes.writeUInt32LE(recorded, 4);
    return bytes;
  };
  const save = async (replay) => JSON.parse(gunzipSync(await matchReplay({ replay, startFrame: 0, log: [], end: 30 })));
  const game = packed("1.5.1", null);
  assert.equal((await save(game)).recorded, recorded);
  assert.equal((await save(packed("1.5.1", recorded - 1))).recorded, recorded - 1);
  assert.equal((await save(packed("1.4.1"))).recorded, undefined);
  const setup = await replayRoot(game);
  const placed = placedRoot(setup, setupLayout(setup, regions));
  assert.equal((await save(new TextEncoder().encode(JSON.stringify(placed)))).recorded, recorded);
  const fresh = await replayRoot(mapReplay({ sides: 2, layout: root().map }));
  assert.equal(fresh.version, "1.5.1");
  assert.ok(fresh.recorded > 0);
});

test("a match continued from a 1.5.3 replay is saved as events", async () => {
  const update = (content) => ({ type: "update", content });
  const kept = update({ orders: [{ index: 0, path: [] }] });
  const replay = gzipSync(JSON.stringify({ ...root(), version: "1.5.3", 5: kept, 20: update({}), 90: { type: "match_over", content: { result: 0 } } }));
  const log = [
    { tick: 20, commands: [{ side: 1, orders: [[3, [[170, 50], [150, 60]]]], production: [{ zone: [1] }, { production_rate: 1, production_type: "tank" }] }] },
    { tick: 21, commands: [{ side: 0, message: "hi" }] },
  ];
  const saved = JSON.parse(gunzipSync(await matchReplay({ replay, startFrame: 10, log, end: 30, result: 1 })));
  assert.deepEqual(Object.keys(saved).filter((key) => /^\d+$/.test(key)), ["5", "20", "30"]);
  assert.deepEqual(saved[5], kept);
  assert.deepEqual(saved[20], update({
    orders: [{ index: 3, path: [[170, 50], [150, 60]] }],
    production: [{ color: 1, production_zone: [1] }, { color: 1, production_rate: 1, production_type: "tank" }],
  }));
  assert.deepEqual(replayEnd(saved), { end: 30, result: 1 });
  assert.equal("end" in saved, false);
});

test("replay lengths come from either format", () => {
  assert.deepEqual(replayEnd({ end: 60, result: 0 }), { end: 60, result: 0 });
  assert.equal(replayFrames({ end: 60, 90: {} }), 60);
  assert.equal(replayFrames({ 40: { type: "update", content: {} }, 90: { type: "match_over", content: { result: 1 } } }), 90);
  assert.equal(replayFrames({ 40: { type: "update", content: {} } }), 40);
  assert.equal(replayFrames({ 40: { 1: [] } }), 0);
  assert.deepEqual(["1.5.2", "1.5.3", "1.5.3.1", "1.6", "2.0", "unknown", null].map(recordsEvents), [false, true, true, true, true, false, false]);
  assert.equal(needsEventRefresh({ version: "1.5.3" }), true);
  assert.equal(needsEventRefresh({ version: "1.5.3", eventsChecked: true }), false);
});

test("the layout lists units in the engine's order and cities with their side", () => {
  const layout = setupLayout(root(), regions);
  assert.deepEqual(layout.units.map((u) => [u.id, u.side, u.list, u.at]), [[0, 0, "infantry", 0], [1, 0, "infantry", 1], [2, 0, "tanks", 0], [3, 1, "infantry", 0]]);
  assert.deepEqual(layout.cities.map((c) => c.side), [0, 1]);
  assert.equal(regionAt(regions, [99, 5]), 0);
  assert.equal(regionAt(regions, [100, 5]), 1);
});

test("a piece moves only on its side's own ground, off water", () => {
  assert.equal(canPlace(regions, terrain, 0, [60, 60]), true);
  assert.equal(canPlace(regions, terrain, 0, [120, 60]), false);
  assert.equal(canPlace(regions, terrain, 0, [44, 10]), false);
  assert.equal(canPlace(regions, terrain, 0, [-5, 10]), false);
});

test("moves of another side's pieces, or onto foreign ground, are ignored", () => {
  const layout = setupLayout(root(), regions);
  applyPlacements(layout, 0, [[UNIT, 0, 20.7, 85.2], [UNIT, 3, 60, 60], [UNIT, 1, 150, 50], [CITY, 0, 70, 30], [CITY, 1, 80, 30]], regions, terrain);
  assert.deepEqual(layout.units[0].position, [20, 85]);
  assert.deepEqual(layout.units[3].position, [170, 50]);
  assert.deepEqual(layout.units[1].position, [50, 50]);
  assert.deepEqual(layout.cities[0].position, [70, 30]);
  assert.deepEqual(layout.cities[1].position, [150, 80]);
});

test("the placed replay records every piece where it stands", () => {
  const original = root(),
    layout = setupLayout(original, regions);
  applyPlacements(layout, 0, [[UNIT, 2, 80, 80], [CITY, 0, 70, 30]], regions, terrain);
  const placed = placedRoot(original, layout);
  assert.deepEqual(placed.map.tanks[0][0], [80, 80]);
  assert.deepEqual(placed.map.cities[0], [70, 30]);
  assert.deepEqual(original.map.tanks[0][0], [80, 20]);
});

test("the setup shows a side only its own units and cities", () => {
  const layout = setupLayout(root(), regions);
  const state = {
    frame: 1,
    dots: [0, 1, 2, 3].map((id) => ({ id, color: id < 3 ? 0 : 1, position: [0, 0], path: [[1, 1]] })),
    core: { cities: [{ position: [50, 80], color: 0 }, { position: [150, 80], color: 1 }], capitals: [{ position: [50, 80], color: 0, city_index: 0 }, { position: [150, 80], color: 1, city_index: 1 }] },
  };
  const view = setupState(state, layout, 0, new Map([[1, [90, 90]], ["c0", [60, 20]]]));
  assert.deepEqual(view.dots.map((d) => d.id), [0, 1, 2]);
  assert.deepEqual(view.dots[1].position, [90, 90]);
  assert.deepEqual(view.core.cities.map((c) => c.position), [[60, 20]]);
  assert.deepEqual(view.core.capitals.map((c) => c.position), [[60, 20]]);
  assert.equal(setupState(state, layout, null, new Map()).dots.length, 4);
});

test("a unit cannot be put on another, but a group can move into its own places", () => {
  const layout = setupLayout(root(), regions);
  // Within 1.05 units' size (25.2 pixels) of unit 1 at (50, 50): refused.
  applyPlacements(layout, 0, [[UNIT, 0, 26, 50]], regions, terrain);
  assert.deepEqual(layout.units[0].position, [20, 50]);
  applyPlacements(layout, 0, [[UNIT, 0, 24, 50]], regions, terrain);
  assert.deepEqual(layout.units[0].position, [24, 50]);
  // Unit 0 moves into unit 1's place as unit 1 moves away, in one turn.
  applyPlacements(layout, 0, [[UNIT, 0, 50, 50], [UNIT, 1, 50, 85]], regions, terrain);
  assert.deepEqual(layout.units[0].position, [50, 50]);
  assert.deepEqual(layout.units[1].position, [50, 85]);
  // A move refused (unit 2 onto unit 0) keeps its place, and a move onto that place fails.
  applyPlacements(layout, 0, [[UNIT, 2, 51, 51], [UNIT, 1, 80, 20]], regions, terrain);
  assert.deepEqual(layout.units[2].position, [80, 20]);
  assert.deepEqual(layout.units[1].position, [50, 85]);
});

test("settled pieces take the nearest free place on their own ground", () => {
  const layout = setupLayout(root(), regions);
  const wanted = new Map([[0, [UNIT, [50, 50]]], [2, [UNIT, [50, 50]]]]);
  const placed = settle(wanted, standing(layout), regions, terrain, 0);
  const points = [...placed.values()];
  for (const point of points) assert.ok(point && canPlace(regions, terrain, 0, point));
  // Clear of unit 1 (at 50, 50) and of each other.
  for (const point of points) assert.ok(Math.hypot(point[0] - 50, point[1] - 50) >= UNIT_GAP);
  assert.ok(Math.hypot(points[0][0] - points[1][0], points[0][1] - points[1][1]) >= UNIT_GAP);
});

test("a clump packs places around its centre, none closer than the gap", () => {
  const spots = clump([100, 100], 19).map(([x, y]) => [Math.trunc(x), Math.trunc(y)]);
  assert.equal(spots.length, 19);
  assert.deepEqual(spots[0], [100, 100]);
  for (let i = 0; i < spots.length; i++)
    for (let j = i + 1; j < spots.length; j++) assert.ok(Math.hypot(spots[i][0] - spots[j][0], spots[i][1] - spots[j][1]) >= UNIT_GAP);
});
