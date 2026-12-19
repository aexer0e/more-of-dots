import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { cellAt, decodePng, loadWorld, locate, nationCell, nationsKeyPrefix, terrainOfImage, worldOf } from '../src/shared/nations.js';
import { columns } from '../share/src/listing.js';
import { matchesReplay, normalize, replaySuggestions, sourceLabel, sourceOfEvent } from '../src/replays/filters.ts';

const root = path.resolve(import.meta.dirname, '..');
const world = await decodePng(new Uint8Array(fs.readFileSync(path.join(root, 'public/nations/world_map.png'))));

/** A PNG of RGB pixels. */
function encodePng(pixels, width, height) {
  const chunk = (name, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length);
    head.write(name, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), body])));
    return Buffer.concat([head, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}

/** A Nations map cut from the world at (x, y) as the game cuts it, without its decorations. */
function piece(x, y) {
  const pixels = new Uint8Array(960 * 540 * 3);
  for (let py = 0; py < 540; py++)
    for (let px = 0; px < 960; px++) {
      const at = ((y + Math.floor((py * 72) / 540)) * 1920 + x + Math.floor((px * 128) / 960)) * world.channels;
      pixels.set(world.pixels.subarray(at, at + 3), (py * 960 + px) * 3);
    }
  return pixels;
}

test('the world terrain is generated from the world map as it is', async () => {
  const terrain = terrainOfImage(world.pixels, world.width, world.height, world.channels);
  assert.deepEqual((await loadWorld()).terrain, worldOf(terrain).terrain, 'run node scripts/nations-world.mjs');
});

/** Where a map was placed, within the two pixels the locator's tolerance allows, and its cell. */
function near(found, x, y) {
  assert.ok(found && Math.abs(found.x - x) <= 2 && Math.abs(found.y - y) <= 2, `${JSON.stringify(found)} is not near ${x},${y}`);
  return found.cell;
}

test('a Nations map is placed where it was cut and named by its centre', async () => {
  const shared = await loadWorld();
  // The eastern desert, as in a replay played at x 1392, y 592.
  assert.equal(near(locate(piece(1392, 592), 960, 540, 3, shared), 1392, 592), 'T16');
  // A replay that saved no mode needs a close fit, which a real piece has.
  assert.equal(near(locate(piece(1392, 592), 960, 540, 3, shared, false), 1392, 592), 'T16');
  // Older versions of the game do not always start a map on a block.
  assert.equal(near(locate(piece(1395, 589), 960, 540, 3, shared, false), 1395, 589), 'T16');
  assert.equal(await nationCell(encodePng(piece(632, 576), 960, 540)), 'J15');
  // A map of nothing but land cannot be placed.
  const grass = new Uint8Array(960 * 540 * 3).map((_, i) => [160, 194, 69][i % 3]);
  assert.equal(locate(grass, 960, 540, 3, shared), null);
  assert.equal(await nationCell(new Uint8Array([1, 2, 3])), null);
});

test('a map drawn by hand is not taken for a Nations map', async () => {
  // A sea with an island, the kind of map a coastline could seem to fit.
  const sea = new Uint8Array(960 * 540 * 3).map((_, i) => [39, 155, 255][i % 3]);
  for (let y = 200; y < 340; y++) for (let x = 380; x < 580; x++) sea.set([160, 194, 69], (y * 960 + x) * 3);
  assert.equal(locate(sea, 960, 540, 3, await loadWorld(), false), null);
});

test('cells run A to Z from the west and 1 to 26 from the north', () => {
  assert.equal(cellAt(0, 0), 'A1');
  assert.equal(cellAt(1919, 1079), 'Z26');
  assert.equal(cellAt(400, 600), 'F15');
  assert.equal(nationsKeyPrefix('Nations F15'), 'nations:F15');
  assert.equal(nationsKeyPrefix('nations a3'), 'nations:A3');
  assert.equal(nationsKeyPrefix(' f15 '), 'nations:F15');
  assert.equal(nationsKeyPrefix('Nations m'), 'nations:M');
  assert.equal(nationsKeyPrefix('nat'), 'nations:');
  assert.equal(nationsKeyPrefix('Nations'), 'nations:');
  assert.equal(nationsKeyPrefix('AA1'), null);
  assert.equal(nationsKeyPrefix('m'), null);
  assert.equal(nationsKeyPrefix('Ann'), null);
});

test('the share worker names Nations maps by their cell', async () => {
  const surface = Buffer.from(encodePng(piece(1392, 592), 960, 540)).toString('base64');
  // Maps the game makes carry their own mode; the map editor's carry a version.
  const replay = (mode, map = { map_surface: surface, mode: '1v1' }) => JSON.stringify({ mode, map, player_usernames: [[{ username: 'a' }], [{ username: 'b' }]], end: 30 });
  const nations = await columns(replay('world'));
  assert.deepEqual([nations.mapKey, nations.custom, nations.mode], ['nations:T16', 2, '1v1']);
  // Versions before 1.4 saved no mode: a map the game made is a Nations map, and one
  // drawn in the map editor is not, whatever it shows.
  const older = await columns(replay(undefined));
  assert.deepEqual([older.mapKey, older.custom], ['nations:T16', 2]);
  const drawn = await columns(replay(undefined, { version: null, map_surface: surface }));
  assert.equal(drawn.custom, 1);
  assert.match(drawn.mapKey, /^custom:/);
  const custom = await columns(replay('1v1'));
  assert.equal(custom.custom, 1);
  assert.match(custom.mapKey, /^custom:[0-9a-f]{64}$/);
});

test('Nations is a map source of its own, and its maps are found by cell', () => {
  assert.equal(sourceOfEvent('Nations'), 'nations');
  assert.equal(sourceOfEvent('Custom'), 'custom');
  assert.equal(sourceOfEvent(null), 'vanilla');
  assert.equal(sourceLabel('nations'), 'Nations');
  const record = (mapKey, mapLabel, mapSource) => ({ names: ['Ann', 'Bob'], normalizedNames: ['ann', 'bob'], mapKey, mapLabel, mapSource,
    variant: mapSource, matchType: '1v1', durationSeconds: 60, modified: 1, teams: [0, 1], winnerTeam: 0, isDraw: false });
  const records = [record('nations:F15', 'Nations F15', 'nations'), record('nations:F15', 'Nations F15', 'nations'),
    record('nations:A3', 'Nations A3', 'nations'), record('custom:a7c91e2f01full', '#a7c91e2f01', 'nations')];
  const filters = (overrides) => ({ query: '', enabledTypes: new Set(), sources: new Set(), durationRange: { min: 0, max: 100 }, mapKey: null, player: null, ...overrides });
  assert.equal(records.filter((r) => matchesReplay(r, filters({ mapKey: 'nations:F15' }))).length, 2);
  assert.equal(records.filter((r) => matchesReplay(r, filters({ sources: new Set(['nations']) }))).length, 4);
  assert.equal(records.filter((r) => matchesReplay(r, filters({ query: normalize('Nations F15') }))).length, 2);
  // A Nations map that could not be placed is still found by its hash.
  assert.equal(records.filter((r) => matchesReplay(r, filters({ query: '#a7c' }))).length, 1);
  const maps = replaySuggestions(records, filters({ query: 'nations' })).filter((item) => item.kind === 'map');
  assert.deepEqual(maps.map((item) => [item.name, item.replayCount, item.source]), [['Nations F15', 2, 'nations'], ['Nations A3', 1, 'nations']]);
});
