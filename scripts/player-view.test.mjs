import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { decodePng } from './recolor-sides.mjs';
import { Renderer } from '../src/player/local-renderer.js';
import { zoomView } from '../src/player/view.js';
import { captureCentre, drawHill, flagPosition, flagSize } from '../src/player/overlays.js';
import { frontLines } from '../src/player/frontline.js';
import { SIDE_NAMES, SIDE_RGB } from '../src/shared/sides.js';
import { tankNames } from '../src/site/drafting/tanks.js';
import { replayArt, battlefieldArt, frameUsesDots, startingSprite, unitArt, unitLayer, unitSize, unitSprite, usesDots } from '../src/shared/unit-art.js';

test('Draft keeps only borders shared by opposing teams and preserves the unfiltered map', () => {
  // Four adjacent territories with shared edges at x = 10, 20 and 30.
  const contours = [0, 10, 20, 30].map(x => [[[x, 0], [x + 10, 0], [x + 10, 10], [x, 10], [x, 0]]]);
  const borders = teams => frontLines(contours, [], [40, 10], teams).map(line => line[0][0]);
  assert.deepEqual(borders(), [10, 20, 30]);
  assert.deepEqual(borders([0, 0, 1, null]), [20]);
  assert.deepEqual(borders([1, 0, 0, 1]), [10, 30]);
  assert.deepEqual(borders([null, null, null, null]), []);
  assert.deepEqual(borders([0, 0, 0, 0]), []);
  assert.deepEqual(borders(null), [10, 20, 30]);
});

test('a city flag stands with the bottom of its pole on the capture centre', () => {
  // The centre of the 10-pixel cell that holds the city, wherever the city is in it.
  assert.deepEqual([[920, 250], [929, 259], [469, 803]].map(captureCentre), [[925, 255], [925, 255], [465, 805]]);
  for (const side of SIDE_NAMES) {
    const { width, height, pixels } = decodePng(readFileSync(new URL(`../public/player-assets/${side}_flag.png`, import.meta.url)));
    const pole = [...Array(width).keys()].filter(x => pixels[((height - 1) * width + x) * 4 + 3] > 127);
    const [x, y] = flagPosition([469, 803]);
    const middle = (pole[0] + pole.at(-1) + 1) / 2;
    assert.ok(Math.abs(x + (middle / width - 0.5) * flagSize[0] - 465) < 0.01, side);
    assert.equal(y + flagSize[1] / 2, 805);
  }
});

test('team playback separates allied boundaries without moving the solid enemy front', () => {
  const contours = [0, 10, 20, 30].map(x => [[[x, 0], [x + 10, 0], [x + 10, 5], [x + 10, 10], [x, 10], [x, 5], [x, 0]]]);
  const teams = [0, 0, 1, 1];
  const allies = [];
  const fronts = frontLines(contours, [], [40, 10], teams, allies);
  assert.deepEqual(fronts, frontLines(contours, [], [40, 10], teams));
  assert.deepEqual(fronts.map(line => line[0][0]), [20]);
  assert.deepEqual(allies.map(line => line[0][0]), [10, 30]);
  const ordinary = [];
  assert.equal(frontLines(contours, [], [40, 10], null, ordinary).length, 3);
  assert.deepEqual(ordinary, []);
});

test('allied dots are 70% of the solid front width and retain their spacing', () => {
  const renderer = new Renderer({ getContext: () => ({}) });
  renderer.begin([1920, 1080]);
  const points = [[10, 20], [300, 20]];
  renderer.line(points);
  renderer.alliedBorder(points);
  const [front, dots] = renderer.draws;
  assert.equal(dots.type, 'allied-border');
  assert.equal(dots.width, front.width * 0.7);
  assert.equal(dots.spacing, 11.7);
});

test('frame styling follows the original sides even without labels or surviving units', () => {
  assert.equal(frameUsesDots({ core: { strength: [300, 100, 0, 0, 0] } }, 2), true);
  assert.equal(frameUsesDots({ core: { strength: [300, 100, 0, 0] } }, 10), false);
  assert.equal(frameUsesDots({ core: {}, render: { contours: Array(8) } }), true);
  assert.equal(frameUsesDots({ core: {} }, 5), true);
  assert.equal(frameUsesDots({ core: {} }, 4), false);
});

test('Play and editor keep real tanks and heavy ships for 5P through 10P', () => {
  for (let sides = 5; sides <= 10; sides++) {
    const outlined = usesDots(sides);
    for (let color = 0; color < sides; color++) {
      for (const type of ['infantry', 'motorised', 'tank']) {
        const name = type === 'tank' ? SIDE_NAMES[color] + '_tank_100' : `dot_${SIDE_NAMES[color]}`;
        assert.ok(battlefieldArt.includes(name));
        assert.equal(startingSprite(sides, color, type), name);
        for (const ship of [true, false]) {
          const dot = { type, color, ship, health: 30, max_health: 100 };
          if (type === 'tank') {
            const sprite = SIDE_NAMES[color] + (ship ? '_heavy_ship' : '_tank_50');
            assert.equal(unitSprite(dot, outlined), sprite);
            assert.equal(unitArt[unitLayer(dot, outlined)], sprite);
            assert.equal(unitSprite(dot, outlined, true), ship ? sprite : SIDE_NAMES[color] + '_tank_15');
            assert.deepEqual(unitSize(dot, outlined), ship ? [36, 18] : [24, 24]);
            continue;
          }
          assert.equal(unitSprite(dot, outlined), name);
          assert.equal(unitSprite(dot, outlined, true), name);
          assert.equal(unitArt[unitLayer(dot, outlined)], name);
          assert.deepEqual(unitSize(dot, outlined), [24, 24]);
        }
      }
    }
  }
});

test('Drafting, Play and the editor agree on the tank sprite in every colour', () => {
  for (const [side, colour] of SIDE_NAMES.entries()) {
    const name = startingSprite(10, side, 'tank');
    assert.equal(name, tankNames[side]);
    assert.equal(name, colour + '_tank_100');
    assert.ok(battlefieldArt.includes(name));
    const { width, height, pixels } = decodePng(readFileSync(new URL('../public/player-assets/' + name + '.png', import.meta.url)));
    const centre = (height / 2 * width + width / 2) * 4;
    assert.notDeepEqual([...pixels.subarray(centre, centre + 3)], [255, 255, 255]);
  }
});

test('all dot textures keep the team colour and black rim, only heavies have white centres', () => {
  for (const [side, color] of SIDE_NAMES.entries()) {
    for (const heavy of [false, true]) {
      const name = heavy ? `dot_heavy_${color}` : `dot_${color}`;
      const { width, height, pixels } = decodePng(readFileSync(new URL(`../public/player-assets/${name}.png`, import.meta.url)));
      const pixel = (x, y) => [...pixels.subarray(4 * (y * width + x), 4 * (y * width + x + 1))];
      assert.equal(width, height);
      assert.equal(pixel(0, 0)[3], 0);
      assert.deepEqual(pixel(Math.round(width * 0.08), height / 2), [0, 0, 0, 255]);
      assert.deepEqual(pixel(Math.round(width * 0.2), height / 2), [...SIDE_RGB[side], 255]);
      assert.deepEqual(pixel(width / 2, height / 2), heavy ? [255, 255, 255, 255] : [...SIDE_RGB[side], 255]);
    }
  }
});

test('replay sprites retain colour, damage, facing dimensions and ship class for every side', () => {
  for (const [color, prefix] of SIDE_NAMES.entries()) {
    for (const type of ['infantry', 'tank', 'motorised']) {
      const dot = { type, color, health: 100, max_health: 100 };
      for (const health of [100, 50, 15]) {
        const name = unitSprite({ ...dot, health });
        assert.equal(name, `${prefix}_${type}_${health}`);
        assert.ok(replayArt.includes(name));
      }
      assert.deepEqual(unitSize(dot), [24, 24]);
      assert.equal(unitSprite(dot, false, true), `${prefix}_${type}_15`);
      const ship = { ...dot, ship: true };
      assert.equal(unitSprite(ship), `${prefix}_${type === 'tank' ? 'heavy_ship' : 'ship'}`);
      assert.equal(unitSprite(ship, false, true), unitSprite(ship));
      assert.deepEqual(unitSize(ship), [36, 18]);
      assert.ok(replayArt.includes(unitSprite(ship)));
    }
  }
  for (const name of replayArt) assert.ok(readFileSync(new URL(`../public/player-assets/${name}.png`, import.meta.url)).length);
});

test('smaller games retain the original unit types, damage levels and ships', () => {
  for (const sides of [2, 3, 4]) {
    const outlined = usesDots(sides), color = sides - 1, prefix = SIDE_NAMES[color];
    for (const type of ['infantry', 'motorised', 'tank']) {
      const dot = { type, color, health: 100, max_health: 100 };
      assert.equal(startingSprite(sides, color, type), `${prefix}_${type}_100`);
      for (const health of [100, 50, 15])
        assert.equal(unitSprite({ ...dot, health }, outlined), `${prefix}_${type}_${health}`);
      assert.equal(unitSprite(dot, outlined, true), `${prefix}_${type}_15`);
      const ship = { ...dot, ship: true };
      assert.equal(unitSprite(ship, outlined), `${prefix}_${type === 'tank' ? 'heavy_ship' : 'ship'}`);
      assert.deepEqual(unitSize(ship, outlined), [36, 18]);
    }
  }
});

test('zoom keeps the map point under the cursor stationary', () => {
  const initial = { zoom: 1, x: 0, y: 0 }, anchor = [.25, .7];
  const zoomed = zoomView(initial, anchor, 2);
  assert.equal(zoomed.zoom, 2);
  for (const [index, axis] of ['x', 'y'].entries())
    assert.ok(Math.abs((anchor[index] - zoomed[axis]) / zoomed.zoom - anchor[index]) < 1e-12);
  assert.deepEqual(zoomView(zoomed, anchor, .5), initial);
});

test('zoom limits and translations keep every viewport edge covered', () => {
  let view = { zoom: 1, x: 0, y: 0 };
  for (const anchor of [[0, 0], [1, 1], [.15, .9], [.9, .2]]) {
    for (const factor of [100, .7, 1.1, .6]) {
      view = zoomView(view, anchor, factor);
      assert.ok(view.zoom >= 1 && view.zoom <= 6);
      assert.ok(view.x <= 0 && view.y <= 0);
      assert.ok(view.x + view.zoom >= 1 && view.y + view.zoom >= 1);
    }
  }
  assert.deepEqual(zoomView(view, [.8, .3], .001), { zoom: 1, x: 0, y: 0 });
});

test("the hill shows how long its holder has held it, in the holder's colour", () => {
  const drawn = [];
  const renderer = { text: (...args) => drawn.push(args) };
  const state = (frame, hill) => ({ core: { frame, hill, city_positions: [[100, 100], [800, 450]] } });
  const hill = { cities: [1], target: 12600, holders: [1], since: 1000, before: [300, 1800] };
  drawHill(renderer, state(2830, hill), [1600, 900]);
  assert.deepEqual(drawn[0].slice(0, 5), ['hill1', '2:01 / 7:00', [0.5, 1 - 410 / 900], SIDE_RGB[1], 'center']);
  // After the win the clock stays at the target.
  drawHill(renderer, state(20000, hill), [1600, 900]);
  assert.equal(drawn[1][1], '7:00 / 7:00');
  // Nothing is drawn while no side holds it, nor in other modes.
  drawHill(renderer, state(50, { ...hill, holders: [-1] }), [1600, 900]);
  drawHill(renderer, state(50, null), [1600, 900]);
  assert.equal(drawn.length, 2);
});
