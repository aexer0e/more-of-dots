import { worldSize } from '../src/shared/world.js';
// Node equivalent of paintFormation for tournament cards generated without a browser.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';
import { battlefieldPlan, replayLayout } from '../src/shared/battlefield.js';
import deployments from '../engine/maps/deployments.json' with { type: 'json' };
import geo from '../engine/maps/geo.json' with { type: 'json' };

const uri = (bytes) => 'data:image/png;base64,' + bytes.toString('base64');
const sources = new Map();
function sprite(name) {
  if (!sources.has(name))
    sources.set(name, uri(fs.readFileSync(new URL('../public/player-assets/' + name + '.png', import.meta.url))));
  return sources.get(name);
}
const num = (n) => (Number.isFinite(+n) ? +n : 0);
function pathData(paths, close = "") {
  return paths
    .filter((points) => points.length)
    .map((points) => 'M' + points.map(([x, y]) => num(x) + ' ' + num(y)).join('L') + close)
    .join('');
}
function lines(paths, color, width) {
  const d = pathData(paths);
  return d ? '<path d="' + d + '" stroke="' + color + '" fill="none" stroke-width="' + width + '" stroke-linejoin="round"/>' : '';
}
export function battlefieldPicture(terrain, map, mode, teams) {
  const plan = battlefieldPlan(map, terrain.readUInt32BE(16), mode, 1200, teams);
  if (!plan) return uri(terrain);
  const { w, h, fills, fronts, bridges, cities, icons, stroke, radius } = plan;
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 ' + w + ' ' + h + '">',
    '<defs>',
    ...[...new Set(icons.map((i) => i.name))].map(
      (name) => '<image id="' + name + '" width="1" height="1" preserveAspectRatio="none" href="' + sprite(name) + '"/>',
    ),
    '</defs>',
    '<image width="' + w + '" height="' + h + '" href="' + uri(terrain) + '"/>',
    ...fills.map(({color, polygons}) =>
      '<path d="' + pathData(polygons, 'Z') + '" fill="' + color + '" fill-rule="evenodd"/>'),
    lines(bridges, '#643c0a', Math.max(15, stroke * 2)),
    lines(fronts, '#141521', stroke),
    ...cities.map(
      ([x, y]) =>
        '<circle cx="' +
        num(x) +
        '" cy="' +
        num(y) +
        '" r="' +
        radius +
        '" fill="#ffff00" stroke="#141521" stroke-width="' +
        stroke * 0.56 +
        '"/>',
    ),
    ...icons.map(
      (i) =>
        '<use href="#' +
        i.name +
        '" transform="translate(' +
        num(i.x - i.w / 2) +
        ' ' +
        num(i.y - i.h / 2) +
        ') scale(' +
        i.w +
        ' ' +
        i.h +
        ')"/>',
    ),
    '</svg>',
  ].join('');
  return uri(new Resvg(svg).render().asPng());
}

export function tournamentPictures(folder) {
  const cache = new Map(),
    formations = new Map();
  return (replay) => {
    if (!replay.thumb) return null;
    if (cache.has(replay.file)) return cache.get(replay.file);
    const terrain = fs.readFileSync(path.join(folder, replay.thumb));
    let result;
    try {
      const bytes = fs.readFileSync(path.join(folder, replay.file));
      const record = JSON.parse(bytes[0] === 31 ? gunzipSync(bytes) : bytes);
      const map = replayLayout(record, deployments, geo);
      if (map) {
        const key = createHash('sha256')
          .update(terrain)
          .update(JSON.stringify([map, record.mode]))
          .digest('hex');
        if (!formations.has(key)) {
          formations.set(
            key,
            battlefieldPicture(map.map_surface ? Buffer.from(map.map_surface, 'base64') : terrain, map, record.mode),
          );
        }
        result = formations.get(key);
      }
    } catch (error) {
      console.warn('Terrain only for ' + replay.file + ': ' + error.message);
    }
    cache.set(replay.file, result ?? uri(terrain));
    return cache.get(replay.file);
  };
}

export function formation(terrain, map) {
  const [w, h] = worldSize(terrain.readUInt32BE(16));
  const point = ([x, y]) => [Math.round((x * 1200) / w), Math.round((y * 675) / h)];
  const sides = Array.from({ length: Math.max(map.infantry?.length || 0, map.tanks?.length || 0) }, (_, i) =>
    [...(map.infantry?.[i] || []), ...(map.motorised?.[i] || []), ...(map.tanks?.[i] || [])].map(point),
  );
  const troops = sides.flat();
  const centers = sides.map((group) =>
    group.length ? [0, 1].map((k) => Math.round(group.reduce((n, p) => n + p[k], 0) / group.length)) : [600, 338],
  );
  const tanks = (map.tanks || []).flat().map(point);
  const cities = (map.cities || []).map(point);
  // Pick an active stretch of each battlefield, with troops from both sides.
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function focus(pool, avoid = []) {
    return (
      pool
        .map((p) => {
          const strengths = sides
            .map((group) => group.reduce((sum, t) => sum + Math.max(0, 1 - distance(p, t) / 175), 0))
            .sort((a, b) => b - a);
          const edge = Math.min(p[0], 1200 - p[0], p[1], 675 - p[1]);
          const value =
            ((strengths[0] || 0) + 3 * (strengths[1] || 0)) * (0.25 + 0.75 * Math.min(1, edge / 172)) -
            avoid.reduce((sum, t) => sum + Math.max(0, 1 - distance(p, t) / 280) * 30, 0);
          return { p, value };
        })
        .sort((a, b) => b.value - a.value)[0]?.p || [600, 338]
    );
  }
  const front = focus(troops);
  const tank = focus(tanks.length ? tanks : troops, [front]);
  // A lone coastal city can leave the whole crop filled with water.
  const active = cities.filter((pt) => troops.some((t) => distance(pt, t) < 130));
  const city = focus(active.length ? active : cities, [front, tank]);
  return { centers, front, tank, city, units: troops.length, tanks: tanks.length, cities: cities.length };
}
