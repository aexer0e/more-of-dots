import assert from 'node:assert/strict';
import test from 'node:test';
import { needsHillCheck, needsMountainRefresh, needsSupplyRefresh, parseTroopStore, reduceTroops, troopCurves, troopLinesMarkup } from '../src/replays/troop-lines.ts';

test('only potentially stale 1.5.1 troop lines need a refresh, once', () => {
  const record = { version: '1.5.1', added: Date.parse('2026-12-14T11:26:01Z') };
  assert.equal(needsSupplyRefresh(record), true);
  assert.equal(needsSupplyRefresh({ ...record, added: record.added - 1 }), false);
  assert.equal(needsSupplyRefresh({ ...record, version: '1.4.1' }), false);
  assert.equal(needsSupplyRefresh({ ...record, cellGroupsChecked: true }), false);
});

test('the store skips damaged lines and keeps the latest entry for a replay', () => {
  const lines = parseTroopStore('{"h":"a","s":[[1,2]]}\nnot json\n{"h":"b","s":[]}\n{"h":"a","s":[[3,4]]}\n{"h":"c","s":[[1');
  assert.deepEqual([...lines.keys()], ['a', 'b']);
  assert.deepEqual(lines.get('a'), [[3, 4]]);
  assert.equal(parseTroopStore('').size, 0);
});

test('each side gets one path, in its own colour, spanning the card', () => {
  const markup = troopLinesMarkup([[10, 5, 2], [10, 8, 9]]);
  assert.equal(markup.match(/<path /g).length, 2);
  assert.match(markup, /troop-side-1/);
  assert.match(markup, /troop-side-2/);
  const paths = [...markup.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
  assert.match(paths[0], /^M0 30C/);
  assert.match(paths[0], / 1000 \d+$/);
});

test('a wiped-out side stops where it reaches zero', () => {
  const [, line] = troopLinesMarkup([[4, 4, 4, 4, 4], [4, 2, 0, 0, 0]]).match(/troop-side-2" d="([^"]+)"/);
  assert.match(line, / 500 970$/);
});

test('reducing averages into even buckets and keeps short series', () => {
  assert.deepEqual(reduceTroops([1, 3, 5, 7], 2), [2, 6]);
  assert.deepEqual(reduceTroops([4, 8]), [4, 8]);
  assert.deepEqual(reduceTroops([]), []);
});

test('curves fit the size of the picture', () => {
  const [line] = troopCurves([[10, 5]], 1200, 630);
  assert.match(line, /^M0 19C/);
  assert.match(line, / 1200 \d+$/);
});

test('replays without troops draw nothing', () => {
  assert.equal(troopLinesMarkup([]), '');
  assert.equal(troopLinesMarkup([[0, 0], [0, 0]]), '');
});

test('draft lines connect actual samples and retain recoveries from zero', () => {
  const [line] = troopCurves([[10, 0, 5, 5, 10]], 100, 100, true);
  assert.equal(line, 'M0 3L25 97L50 50L75 50L100 3');
});

test('site lines of 1.5.1 and 1.5.2 replays are made once more for the mountain rule', () => {
  assert.equal(needsMountainRefresh({ version: '1.5.2' }), true);
  assert.equal(needsMountainRefresh({ version: '1.5.2', mountainsChecked: true }), false);
  for (const version of ['1.4.1', '1.5.3', undefined]) assert.equal(needsMountainRefresh({ version }), false);
});

test('kept 1.5.4 replays are read once more to find King of the Mountain games', () => {
  assert.equal(needsHillCheck({ version: '1.5.4' }), true);
  assert.equal(needsHillCheck({ version: '1.5.4', kothChecked: true }), false);
  for (const version of ['1.5.3', '1.5.5', null, undefined]) assert.equal(needsHillCheck({ version }), false);
});
