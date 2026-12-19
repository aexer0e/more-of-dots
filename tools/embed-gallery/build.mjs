// Standalone design review. Uses only public GETs and writes into ignored build/.
// node tools/embed-gallery/build.mjs [--refresh] [--redraw]   then run npm run gallery.
import fs from 'node:fs';
import { battlefieldPicture, tournamentPictures, formation as positions } from '../../scripts/battlefield-picture.mjs';
import { sidePalette } from '../../src/shared/sides.js';
import { replayLayout } from '../../src/shared/battlefield.js';
import deployments from '../../engine/maps/deployments.json' with { type: 'json' };
import geo from '../../engine/maps/geo.json' with { type: 'json' };
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..'),
  out = path.join(root, 'build/embed-gallery');
const site = 'https://aexer0e.dev/wod-replay-player/',
  api = 'https://wod-replays.moreofdots.workers.dev/replays';
const cache = path.join(root, 'build/embed-gallery-data');
fs.mkdirSync(cache, { recursive: true });
fs.mkdirSync(out, { recursive: true });
const png = (bytes) => 'data:image/png;base64,' + bytes.toString('base64');
async function read(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error(url + ' ' + response.status);
  return response;
}
const json = async (url) => (await read(url)).json();
const binary = async (url) => Buffer.from(await (await read(url)).arrayBuffer());
async function snapshot() {
  const [index, drafts, version] = await Promise.all(
    ['og/pages.json', 'api/drafts', 'version.json'].map((url) => json(site + url)),
  );
  const rows = new Map();
  for (let offset = 0; ;) {
    const result = await json(api + '?limit=48&offset=' + offset);
    for (const { id, players, version, frames, mode, map, mapKey } of result.replays) {
      if (/^[a-f0-9]{16}$/.test(id)) rows.set(id, { id, players, version, frames, mode, map, mapKey });
    }
    offset += result.replays.length;
    if (!result.replays.length || offset >= result.total) break;
  }
  const pages = {};
  for (const [key, entry] of Object.entries(index.pages)) {
    if (entry.image && !/^og\/[a-z0-9_/-]+\.png$/i.test(entry.image)) throw Error('Unexpected image path');
    pages[key] = entry;
  }
  const info = { site, version, pages, aliases: index.aliases, drafts, replays: [...rows.values()] };
  fs.writeFileSync(path.join(cache, 'public.json'), JSON.stringify(info));
  return info;
}
const file = path.join(cache, 'public.json');
const info = process.argv.includes('--refresh') || !fs.existsSync(file) ? await snapshot() : JSON.parse(fs.readFileSync(file));
// One fixture per layout, with stable links for comparisons between revisions.
const indexed = info.pages;
const paths = ['', 'gt3', 'gt3/replays', 'gt3/113', 'gt3/113/4-city', 'gt3/3'];
info.pages = Object.fromEntries(paths.filter((k) => indexed[k]).map((k) => [k, indexed[k]]));
const drafts = new Map();
for (const game of info.drafts) {
  const format = [0, 1].map((team) => game.players.filter((p) => p.team === team).length).join('v');
  if (!drafts.has(format) || (game.label === '6467' && game.winner === 0)) drafts.set(format, game);
}
info.drafts = [...drafts.values()].sort((a, b) => b.players.length - a.players.length);
const modes = new Map();
// The old index classifies both of these recordings as 1v1.
const preferred = {
  '1v1': '42837610f6b99f85',
  '10P': '90e55f82f3add4f8',
  Blitz: 'c0e51e4f359385c7',
  Nations: 'a582cc3a4911d120',
};
for (const [mode, id] of Object.entries(preferred)) {
  const row = info.replays.find((r) => r.id === id);
  if (row) modes.set(mode, { ...row, mode });
}
for (const r of info.replays) if (r.mode && !modes.has(r.mode)) modes.set(r.mode, r);
if (!modes.has('7P'))
  modes.set('7P', {
    id: '7p-sample',
    sample: true,
    mode: '7P',
    frames: 16200,
    map: '500',
    players: ['Azure', 'Ember', 'Fern', 'Violet', 'Snow', 'Amber', 'Slate'],
  });
const order = ['1v1', '2v2', '3P', '4P', '5P', '6P', '7P', '8P', '9P', '10P'];
info.replays = [...modes.values()].sort((a, b) => (order.indexOf(a.mode) + 1 || 99) - (order.indexOf(b.mode) + 1 || 99));

info.fields = {};
info.colors = sidePalette(['#467dff', '#ff504b', '#bc5beb', '#ff8835']);
info.formations = {};
// Store only the positions needed for labels and detail crops, in preview coordinates.
function formation(key, terrain, map) { info.formations[key] = positions(terrain, map); }
for (const key of Object.keys(geo)) {
  const bytes = fs.readFileSync(path.join(root, 'engine/maps/Assets/geo_maps', key + '.png'));
  formation(key, bytes, geo[key]);
  info.fields[key] = battlefieldPicture(bytes, geo[key], 'classic');
}
// Only store deployment data, never orders, chat, auth or local replay paths.
async function opening(url, id) {
  const cached = path.join(cache, id + '.json');
  if (fs.existsSync(cached) && !process.argv.includes('--refresh')) return JSON.parse(fs.readFileSync(cached));
  const bytes = await binary(url);
  const record = JSON.parse(bytes[0] === 31 ? gunzipSync(bytes) : bytes);
  const source = replayLayout(record, deployments, geo);
  if (!source) return null;
  const { infantry, tanks, motorised, bridges, cities, capitals, map_surface, path: mapPath } = source;
  const data = { mode: record.mode, map: { infantry, tanks, motorised, bridges, cities, capitals, map_surface, path: mapPath } };
  fs.writeFileSync(cached, JSON.stringify(data));
  return data;
}
function mapImage(map) {
  if (map.map_surface) return Buffer.from(map.map_surface, 'base64');
  const url = String(map.path).toLowerCase();
  if (!/^assets\/[a-z_]+\/[a-z0-9_]+\.png$/.test(url)) throw Error('Unexpected terrain path');
  const asset = path.join(root, 'engine/maps/Assets', url.slice(7));
  return fs.readFileSync(fs.existsSync(asset) ? asset : path.join(root, 'engine/maps', path.basename(url)));
}
for (const game of info.drafts) {
  if (!/^[a-z0-9-]+$/i.test(game.id)) continue;
  const cached = path.join(cache, game.id + '.png');
  const data = await opening(site + 'api/drafts/' + game.id + '.rep', game.id);
  if (!data) throw Error('Missing draft formation ' + game.id);
  const terrain = mapImage(data.map);
  formation(game.id, terrain, data.map);
  if (!fs.existsSync(cached) || process.argv.includes('--redraw') || process.argv.includes('--refresh')) {
    const teams = [];
    for (const p of game.players) teams[p.side] = p.team;
    const picture = battlefieldPicture(terrain, data.map, data.mode, teams);
    fs.writeFileSync(cached, Buffer.from(picture.split(',')[1], 'base64'));
  }
  info.fields[game.id] = png(fs.readFileSync(cached));
}
for (const r of info.replays) {
  const data = r.sample ? { mode: 'classic', map: { ...deployments[r.map].classic } } : await opening(api + '/' + r.id, r.id);
  if (!data) throw Error('Missing deployment for ' + r.mode + ' ' + r.id);
  const terrain = mapImage(data.map);
  formation(r.id, terrain, data.map);
  info.fields[r.id] = battlefieldPicture(terrain, data.map, data.mode);
}
const gt3 = path.join(root, 'build/site/tournaments/gt3');
const tournamentFile = path.join(gt3, 'tournament.json');
if (fs.existsSync(tournamentFile)) {
  const games = JSON.parse(fs.readFileSync(tournamentFile)).replays.filter((r) => r.match === 113);
  const picture = tournamentPictures(gt3);
  const game = games.find((r) => r.map === '4 City');
  for (const [key, replay] of [
    ['game', game],
    ['series', games[0]],
  ]) {
    if (!replay) continue;
    info.fields[key] = picture(replay);
    const bytes = fs.readFileSync(path.join(gt3, replay.file));
    const record = JSON.parse(bytes[0] === 31 ? gunzipSync(bytes) : bytes);
    const map = replayLayout(record, deployments, geo);
    if (map) {
      formation(key, map.map_surface ? mapImage(map) : fs.readFileSync(path.join(gt3, replay.thumb)), map);
      info.formations[key].players = replay.players;
      info.formations[key].map = replay.map;
    }
  }
}
// Capture exactly what a link unfurl sees. Persist the published artwork separately
// so a missing card and a failed network request never look like the same thing.
const currentDir = path.join(out, 'current');
fs.mkdirSync(currentDir, { recursive: true });
async function readPreview(route) {
  const html = await (await read(site + route)).text();
  const tags = new Map(
    [...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)"/gi)].map(([, name, value]) => [
      name,
      value.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)),
    ]),
  );
  const title = tags.get('og:title') || html.match(/<title>([^<]*)<\/title>/i)?.[1];
  const description = tags.get('og:description') || tags.get('description');
  if (!title || !description) throw Error('Missing site metadata on ' + route);
  const preview = { title, description, siteName: tags.get('og:site_name') || null };
  const url = tags.get('og:image');
  if (url) {
    const rel = url.slice(site.length).replace(/\?v=\d+$/, '');
    if (!url.startsWith(site) || !/^og\/[a-z0-9_/-]+\.(jpg|png)$/i.test(rel)) throw Error('Unexpected card URL');
    const name = rel.replaceAll('/', '-');
    const dest = path.join(currentDir, name);
    if (!fs.existsSync(dest) || process.argv.includes('--refresh')) fs.writeFileSync(dest, await binary(url));
    preview.image = 'current/' + name;
  }
  return preview;
}
const routes = [
  ...Object.keys(info.pages),
  'drafting',
  'leaderboard',
  'play', 'play?room=1234', 'play?new=experiment', 'play?from=<id>', 's?=<link>', 'mine/<id>', 'r/<missing-id>',
  ...info.drafts.map((g) => 'drafting?match=' + encodeURIComponent(g.id)),
  ...info.replays.filter((r) => !r.sample).map((r) => 'r/' + r.id),
];
info.current = {};
for (let i = 0; i < routes.length; i += 4) {
  await Promise.all(
    routes.slice(i, i + 4).map(async (route) => {
      info.current[route] = await readPreview(route);
    }),
  );
}
info.captured = new Date().toISOString().slice(0, 10);
for (const f of ['Inter-500.ttf', 'Inter-700.ttf', 'OFL.txt'])
  fs.copyFileSync(path.join(root, 'scripts/og', f), path.join(out, f));
fs.writeFileSync(path.join(out, 'data.js'), 'window.galleryData=' + JSON.stringify(info) + ';\n');
console.log(
  'Public snapshot',
  info.version,
  info.drafts.length,
  'drafts',
  info.replays.length,
  'shared replays',
  Object.keys(info.pages).length,
  'indexed pages',
);
for (const f of [
  'avatar.svg',
  'index.html',
  'fable.js',
  'opus.js',
  'neon.js',
  'matches.js',
  'sets.js',
  'links.js',
  'art.js',
  'gallery.js',
  'review.js',
  'style.css',
])
  fs.copyFileSync(path.join(here, f), path.join(out, f));

for (const key of ['yellow_sea', 'vietnam'])
  fs.copyFileSync(path.join(root, 'engine/maps/Assets/geo_maps', key + '.png'), path.join(out, key + '.png'));
await import('./match-data.mjs');
