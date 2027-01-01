import assert from 'node:assert/strict';
import test from 'node:test';
import { FFA_TYPES, HILL_TYPES, MATCH_TYPES, matchType, matchesReplay, modeLabels, modeSummary, matchupTitle, normalize, replaySuggestions, toggleMatchType, typeName } from '../src/replays/filters.ts';
import { details, matchType as workerMatchType } from '../share/src/replay.js';
import { canonical, expiry } from '../share/src/leaderboard.js';
import { columns, MATCH_TYPES as WORKER_TYPES, troopsOf } from '../share/src/listing.js';

const filters = (overrides = {}) => ({ query: '', enabledTypes: new Set(MATCH_TYPES), sources: new Set(['vanilla', 'custom']),
  durationRange: { min: 0, max: 1000 }, player: null, mapKey: null, ...overrides });
const record = (names, mapKey, overrides = {}) => ({ names, normalizedNames: names.map(normalize), mapKey,
  mapLabel: mapKey === 'f14' ? 'Fahero 14' : mapKey === 'z25' ? 'Zolamare 25' : '#a7c91e2f01',
  mapSource: mapKey.startsWith('custom:') ? 'custom' : 'vanilla', variant: mapKey.startsWith('custom:') ? 'custom' : 'vanilla',
  matchType: '1v1', durationSeconds: 120,
  modified: 100, teams: names.map((_, index) => index), winnerTeam: 0, isDraw: false, ...overrides });
const records = [record(['Ann', 'Bob'], 'f14'), record(['Anna', 'Bob'], 'f14'), record(['Ann', 'Cara'], 'z25'),
  record(['Ann', 'Bob'], 'custom:a7c91e2f01full'), record(['Ann', 'Dan'], 'f14', { winnerTeam: -1, isDraw: true })];

test('exact player and map selections combine, while draft search matches either entity', () => {
  assert.equal(records.filter(r => matchesReplay(r, filters({ player: 'ann' }))).length, 4);
  assert.equal(records.filter(r => matchesReplay(r, filters({ player: 'ann', mapKey: 'f14' }))).length, 2);
  assert.equal(records.filter(r => matchesReplay(r, filters({ query: 'anna' }))).length, 1);
  assert.equal(records.filter(r => matchesReplay(r, filters({ query: 'zolamare' }))).length, 1);
  assert.equal(records.filter(r => matchesReplay(r, filters({ query: '#a7c' }))).length, 1);
  assert.equal(records.filter(r => matchesReplay(r, filters({ query: '#a7c91e2f01full' }))).length, 1);
  assert.equal(replaySuggestions(records, filters({ query: '#' })).length, 1);
});

test('source, mode and inclusive duration constraints apply together', () => {
  assert.equal(records.filter(r => matchesReplay(r, filters({ sources: new Set(['custom']) }))).length, 1);
  assert.equal(records.filter(r => matchesReplay(r, filters({ enabledTypes: new Set(['3P']) }))).length, 0);
  assert.ok(matchesReplay(records[0], filters({ durationRange: { min: 120, max: 120 } })));
  assert.ok(!matchesReplay(records[0], filters({ durationRange: { min: 121, max: 500 } })));
  assert.ok(matchesReplay(records[0], filters({ sources: new Set() })));
});

test('map suggestions replace current map, keep selected player and retain full keys', () => {
  const items = replaySuggestions(records, filters({ player: 'ann', mapKey: 'f14' }));
  const maps = items.filter(item => item.kind === 'map');
  assert.deepEqual(maps.map(item => [item.key, item.replayCount]), [['f14', 2], ['custom:a7c91e2f01full', 1], ['z25', 1]]);
  assert.equal(replaySuggestions(records, filters({ query: 'a7c91e2f01full' }))[0].key, 'custom:a7c91e2f01full');
  const players = items.filter(item => item.kind === 'player');
  assert.ok(players.some(item => item.name === 'Anna'), 'alternative players remain selectable on the current map');
  assert.ok(!players.some(item => item.name === 'Cara'), 'players respect the selected map');
});

test('player autocomplete preserves wins, losses, draws and frequent opponents', () => {
  const items = replaySuggestions(records, filters({ mapKey: 'f14' }));
  const ann = items.find(item => item.kind === 'player' && item.key === 'ann');
  assert.deepEqual([ann.replayCount, ann.winCount, ann.lossCount, ann.drawCount], [2, 1, 0, 1]);
  assert.deepEqual(ann.opponents, ['Bob', 'Dan']);
  const bob = items.find(item => item.kind === 'player' && item.key === 'bob');
  assert.equal(bob.lossCount, 2);
});

test('both suggestion groups have their own limit and exact matches rank first', () => {
  const items = replaySuggestions(records, filters({ query: 'ann' }), 1);
  assert.equal(items[0].name, 'Ann');
  const all = replaySuggestions(records, filters(), 1);
  assert.deepEqual(all.map(item => item.kind), ['player', 'map']);
  assert.deepEqual(replaySuggestions(records, filters({ query: 'no-match' })), []);
});

test('same mode clears to all, different mode replaces selection', () => {
  const duel = toggleMatchType(new Set(), '1v1');
  assert.deepEqual([...duel], ['1v1']);
  assert.deepEqual([...toggleMatchType(duel, '1v1')], []);
  assert.deepEqual([...toggleMatchType(duel, '3P')], ['3P']);
});

test('nothing chosen in Mode or Map shows every replay', () => {
  const duel = { ...records[0], matchType: '1v1', variant: 'custom' };
  assert.ok(matchesReplay(duel, filters({ enabledTypes: new Set(), sources: new Set() })));
  assert.ok(!matchesReplay(duel, filters({ enabledTypes: new Set(['2v2']), sources: new Set() })));
  assert.ok(!matchesReplay(duel, filters({ enabledTypes: new Set(), sources: new Set(['vanilla']) })));
  assert.equal(modeSummary(new Set()), 'All');
});

test('experiment is a mode, so its replays still filter by map source', () => {
  const experiment = record(['Ann', 'Eve'], 'f14', { matchType: 'Experiment', variant: 'custom' });
  assert.ok(matchesReplay(experiment, filters({ enabledTypes: new Set(['Experiment']), sources: new Set(['custom']) })));
  assert.ok(!matchesReplay(experiment, filters({ enabledTypes: new Set(['Experiment']), sources: new Set(['vanilla']) })));
  assert.ok(!matchesReplay(experiment, filters({ enabledTypes: new Set(['1v1']) })));
});

test('2v2 teammates win together and are not each other\'s opponents', () => {
  const duo = record(['Ann', 'Bob', 'Cara', 'Dan'], 'f14', { matchType: '2v2', teams: [0, 0, 1, 1], winnerTeam: 1 });
  const [ann] = replaySuggestions([duo], filters({ query: 'ann' }));
  assert.equal(ann.winCount, 0);
  assert.equal(ann.lossCount, 1);
  assert.deepEqual(ann.opponents, ['Cara', 'Dan']);
  const [dan] = replaySuggestions([duo], filters({ query: 'dan' }));
  assert.equal(dan.winCount, 1);
  assert.ok(matchesReplay(duo, filters({ player: 'bob' })), 'each teammate can be filtered on');
});

test('matchup titles group teammates', () => {
  const players = [{ name: 'a', teamIndex: 0 }, { name: 'b', teamIndex: 0 }, { name: 'c', teamIndex: 1 }, { name: 'd', teamIndex: 1 }];
  assert.equal(matchupTitle(players), 'a & b vs c & d');
  assert.equal(matchupTitle(players, '-vs-', ' _ '), 'a _ b-vs-c _ d');
  assert.equal(matchupTitle([{ name: 'a' }, { name: 'b' }, { name: 'c' }]), 'a vs b vs c');
});

test('Blitz stays distinct from duels in both libraries and shared replay filters', async () => {
  const mode = matchType('blitz', 2, 1);
  assert.equal(mode, 'Blitz');
  const game = record(['Ann', 'Eve'], 'f14', { matchType: mode });
  assert.ok(matchesReplay(game, filters({ enabledTypes: new Set(['Blitz']) })));
  assert.ok(!matchesReplay(game, filters({ enabledTypes: new Set(['1v1']) })));
  const shared = await columns(JSON.stringify({ version: '1.5.2', mode: 'blitz', map: { path: 'assets/fahero_maps/map14.png' }, player_usernames: [['Ann'], ['Eve']] }));
  assert.equal(shared.mode, mode);
  assert.equal(modeSummary(new Set([mode])), 'Blitz');
});

test('the match format comes from the mode, or from the sides and team size', () => {
  assert.equal(matchType('v3', 3, 1), '3P');
  assert.equal(matchType('avalanche', 2, 1), 'Avalanche');
  assert.equal(matchType('ffa', 4, 1), '4P');
  assert.equal(matchType(null, 2, 2), '2v2');
  assert.equal(matchType(undefined, 2, 1), '1v1');
  assert.equal(matchType('unknown', 3, 1), '3P');
  // Three- and four-colour maps can be saved with a two-sided mode.
  assert.equal(matchType('1v1', 3, 1), '3P');
  assert.equal(matchType('2v2', 4, 1), '4P');
  assert.equal(matchType('2v2', 2, 2), '2v2');
});

test('free-for-alls are named by their number of players, up to ten', () => {
  assert.deepEqual(FFA_TYPES, ['3P', '4P', '5P', '6P', '7P', '8P', '9P', '10P']);
  assert.equal(matchType('classic', 10, 1), '10P');
  assert.equal(matchType('ffa', 6, 1), '6P');
  assert.equal(matchType('1v1', 7, 1), '7P');
  assert.equal(matchType('v4', 2, 1), '4P', 'an older saved mode still names its size');
  assert.equal(matchType(null, 12, 1), '10P');
  assert.deepEqual(WORKER_TYPES, MATCH_TYPES, 'the share worker lists the same formats');
  for (const mode of [null, '1v1', '2v2', 'v3', 'v4', 'ffa', 'classic', 'blitz', 'experiment', 'avalanche', 'king_of_the_mountain'])
    for (let sides = 1; sides <= 11; sides++)
      for (const team of [1, 2]) assert.equal(workerMatchType(mode, sides, team), matchType(mode, sides, team), `${mode} ${sides} ${team}`);
});

test('the Mode filter folds the free-for-all counts into FFA', () => {
  assert.deepEqual(modeLabels(new Set(MATCH_TYPES)), ['1v1', '2v2', 'FFA', 'King of the Hill', 'Blitz', 'Experiment', 'Avalanche']);
  assert.deepEqual(modeLabels(new Set(['3P', '4P'])), ['FFA 3P-4P']);
  assert.deepEqual(modeLabels(new Set(['1v1', '10P'])), ['1v1', 'FFA 10P']);
  assert.deepEqual(modeLabels(new Set(['3P', '10P'])), ['FFA 3, 10P']);
  assert.equal(modeSummary(new Set(MATCH_TYPES)), 'All');
  assert.equal(modeSummary(new Set(MATCH_TYPES.filter((type) => type !== '3P'))), '7 modes');
  assert.equal(modeSummary(new Set(['1v1', ...FFA_TYPES])), '1v1, FFA');
  assert.equal(modeSummary(new Set(['1v1'])), '1v1');
});

test('King of the Hill is a mode of its own, by its number of players', () => {
  assert.deepEqual(HILL_TYPES, [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `KOTH ${n}P`));
  assert.equal(matchType('king_of_the_mountain', 2, 1), 'KOTH 2P');
  assert.equal(matchType('king_of_the_mountain', 8, 1), 'KOTH 8P');
  assert.equal(typeName('KOTH 8P'), 'King of the Hill 8P');
  assert.equal(typeName('8P'), '8P');
  assert.deepEqual(modeLabels(new Set(['8P', 'KOTH 2P', 'KOTH 3P'])), ['FFA 8P', 'King of the Hill 2P-3P']);
  assert.equal(modeSummary(new Set(HILL_TYPES)), 'King of the Hill');
  const game = record(['Ann', 'Eve'], 'f14', { matchType: 'KOTH 2P' });
  assert.equal(matchesReplay(game, filters({ enabledTypes: new Set(['1v1']) })), false);
  assert.equal(matchesReplay(game, filters({ enabledTypes: new Set(HILL_TYPES) })), true);
});

test('card troop lines are kept for up to ten sides', () => {
  assert.equal(troopsOf(Array.from({ length: 10 }, () => [1, 2])), JSON.stringify(Array.from({ length: 10 }, () => [1, 2])));
  assert.equal(troopsOf(Array.from({ length: 11 }, () => [1])), null);
});

test('the share worker reads the fields of a replay, not those of its map or orders', () => {
  const text = JSON.stringify({ version: '1.4.1', map: { path: 'assets/fahero_maps/map4.png', mode: 'v4' },
    player_usernames: [[{ username: 'a' }, { username: 'b' }], [{ username: 'c' }, { username: 'd' }]], mode: '2v2',
    10: [{ mode: 'experiment', end: 3 }], 250: [] });
  assert.deepEqual(details(text), { players: ['a & b', 'c & d'], frames: 250, version: '1.4.1', mode: '2v2', custom: false, nations: false, saysNations: false,
    mapRef: 'assets/fahero_maps/map4.png', surface: null });
  const custom = details(JSON.stringify({ custom_map: { map_surface: 'iVBORw0KGgo=' }, player_names: ['x', 'y', 'z'], end: 90 }));
  assert.deepEqual([custom.mode, custom.custom, custom.mapRef, custom.frames, custom.players], ['3P', true, null, 90, ['x', 'y', 'z']]);
});

test('the share worker asks the same leaderboard question in one form', () => {
  const ask = (query) => canonical('/v1/leaderboard/refresh', new URLSearchParams(query));
  assert.equal(ask('player=b&days=7&player=a&player=a&since=123&board=world'), '/v1/leaderboard/refresh?board=world&days=7&player=a&player=b');
  assert.equal(ask('board=other&days=5'), '/v1/leaderboard/refresh?board=elo&days=0');
  assert.equal(ask(Array.from({ length: 12 }, (_, i) => `player=p${i}`).join('&')), null);
  assert.equal(canonical('/v1/leaderboard', new URLSearchParams('player=a')), '/v1/leaderboard');
  assert.equal(canonical('/v1/nations', new URLSearchParams()), null);
});

test('the share worker keeps a leaderboard answer until the next snapshot is due', () => {
  const now = 1_000_000_000;
  assert.equal(expiry({ capturedAt: now / 1000 - 30, refreshIntervalSeconds: 120 }, now), now + 100_000);
  assert.equal(expiry({ capturedAt: now / 1000 - 500, refreshIntervalSeconds: 120 }, now), now + 20_000);
  assert.equal(expiry({}, now), now + 120_000);
});

test('the share worker keys maps as More of Dots tells them apart', async () => {
  const official = await columns(JSON.stringify({ map: { path: 'Assets\\Fahero_maps\\map4.png' }, player_names: ['a', 'b'], end: 30 }));
  assert.equal(official.mapKey, 'vanilla:assets/fahero_maps/map4.png');
  const image = 'iVBORw0KGgo=';
  const custom = await columns(JSON.stringify({ custom_map: { map_surface: image }, player_names: ['a', 'b'], end: 30 }));
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(image, 'base64'))).toString('hex');
  assert.equal(custom.mapKey, `custom:${digest}`);
});
