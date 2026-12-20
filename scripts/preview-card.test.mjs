import test from 'node:test';
import assert from 'node:assert/strict';
import deployments from '../engine/maps/deployments.json' with { type: 'json' };
import { createCanvas } from '@napi-rs/canvas';
import { drawMatch, matchFacts, mapName, previewMap } from '../src/shared/preview-card.js';

test('Duel starts with time, follows the starting sides and leaves results out', () => {
  const layout = { mode: 'blitz', ref: 'assets/maps/map38.png', map: { infantry: [[[200, 0]], [[100, 0]]] } };
  const facts = matchFacts(
    {
      players: ['Blue', 'Red'],
      frames: 11580,
      version: '1.5.2',
      winner: 1,
      troops: [
        [4, 3, 0, 0, 0, 0, 0, 0],
        [1, 2, 3, 5, 6, 6, 9, 10],
      ],
    },
    layout,
  );
  assert.deepEqual(facts.labels, ['6:26', 'Blitz', 'Zolamare 38']);
  assert.equal(facts.version, 'v1.5.2');
  assert.equal(facts.redLeft, true);
  assert.deepEqual(facts.lines, [
    [4, 3, 0, 0, 0, 0, 0, 0],
    [1, 2, 3, 5, 6, 6, 9, 10],
  ]);
  assert.equal('winner' in facts, false);
  assert.equal(mapName('52'), 'Zolamare 52');
  assert.equal(mapName(null), 'Custom map');
});

test('Draft captain order does not change sums by starting colour', () => {
  const players = ['A', 'B', 'C', 'D'];
  const draft = players.map((name, side) => ({ name, side, team: side % 2, captain: side > 1 }));
  const facts = matchFacts({ players, draft, frames: 30, troops: players.map((_, i) => Array(8).fill(i + 1)) });
  assert.deepEqual(
    facts.groups.map((g) => g.map((p) => p.name)),
    [
      ['C', 'A'],
      ['D', 'B'],
    ],
  );
  assert.deepEqual(facts.lines, [Array(8).fill(4), Array(8).fill(6)]);
  assert.deepEqual(facts.labels, ['0:01', '2v2', 'Custom map']);
});

test('Co-op and FFA retain separate player and side counts', () => {
  const coop = matchFacts({ players: ['A & B', 'C & D'], frames: 30 });
  assert.equal(coop.ffa, false);
  assert.equal(coop.people.length, 4);
  const ffa = matchFacts({ players: ['A', 'B', 'C', 'D'], frames: 30 });
  assert.equal(ffa.ffa, true);
  assert.equal(ffa.labels[1], '4P FFA');
});

test('Draft histories retain a late change of lead and omit incomplete teams', () => {
  const players = ['A', 'B', 'C', 'D'];
  const draft = players.map((name, side) => ({ name, side, team: side % 2, captain: side < 2 }));
  const troops = [
    [12, 7, 5, 8, 12],
    [11, 9, 8, 7, 3],
    [8, 6, 3, 6, 8],
    [10, 8, 7, 4, 2],
  ];
  const game = { players, draft, frames: 150, troops };
  assert.deepEqual(matchFacts(game).lines, [
    [20, 13, 8, 14, 20],
    [21, 17, 15, 11, 5],
  ]);
  assert.equal(matchFacts({ ...game, troops: troops.slice(0, 3) }).lines, null);
});

test('Series split the timeline by duration and preserve colours after side swaps', () => {
  const players = ['A', 'B'];
  const series = [
    {
      players,
      frames: 30,
      troops: [
        [4, 5],
        [8, 9],
      ],
    },
    {
      players: ['B', 'A'],
      frames: 90,
      troops: [
        [6, 7],
        [2, 4],
      ],
    },
  ];
  assert.deepEqual(matchFacts({ players, series, frames: 120 }).charts, [
    {
      start: 0,
      end: 0.25,
      lines: [
        [4, 5],
        [8, 9],
      ],
    },
    {
      start: 0.25,
      end: 1,
      lines: [
        [2, 4],
        [6, 7],
      ],
    },
  ]);
});

test('official labels match the game catalog and respect explicit families', () => {
  for (const [id, modes] of Object.entries(deployments)) {
    const file = Object.values(modes)[0].path;
    assert.equal(mapName(id), mapName(file), file);
  }
  assert.equal(mapName('assets/fahero_maps/map38.png'), 'Fahero 38');
  assert.equal(mapName('55'), 'Zolamare 55');
  assert.equal(mapName(0), 'Fahero 0');
  assert.equal(mapName('600'), 'FFA 600');
  assert.equal(mapName('assets/eronion_maps/azure_rivers.png'), 'Azure Rivers');
  assert.equal(previewMap({ label: '5 City' }), '5 City');
});

test('Nations omits the map placeholder and separates the version from the header', () => {
  const facts = matchFacts({ players: ['A','B'], frames: 90, version: '1.5.2' }, {mode:'world'});
  assert.deepEqual(facts.labels, ['0:03','Nations']);
  assert.equal(facts.version, 'v1.5.2');
  assert.equal(previewMap({ mapKey: 'nations:S6' }), '');
});

test('draft codes resolve verified aliases and never expose a hash', () => {
  const mapKey = 'custom:db68f0f57b3439b72d2858833ae1437693b1150e4ebcdf2b7daced3b1b469151';
  const codes = { d4840cd42ec531a31b77939e4f10f9b6b474bf03e68f03e376ec72c7222dee7c: '6451' };
  assert.equal(previewMap({ mapKey, codes, label: '#db68f0f57b' }), '6451');
  assert.equal(previewMap({ mapKey, codes: {}, label: '#db68f0f57b' }), 'Custom map');
  assert.equal(previewMap({ mapKey, codes: {}, label: '0052' }), '0052');
  assert.equal(previewMap({ mapKey, codes }), '6451');
});

test('match backgrounds keep the same shade from edge to edge', () => {
  const field = createCanvas(1200, 630);
  const terrain = field.getContext('2d');
  terrain.fillStyle = '#91bb72';
  terrain.fillRect(0, 0, 1200, 630);
  for (const players of [['A', 'B'], ['A & B', 'C & D'], ['A', 'B', 'C', 'D']]) {
    const ctx = createCanvas(1200, 630).getContext('2d');
    drawMatch(ctx, field, matchFacts({ players, frames: 900 }, {}));
    const pixel = (x, y) => ctx.getImageData(x, y, 1, 1).data;
    for (const [x, y] of [[4, 200], [1195, 200], [600, 4], [1195, 625]]) {
      assert.deepEqual(pixel(x, y), pixel(600, 200));
    }
  }
});
