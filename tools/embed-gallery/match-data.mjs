// Enrich only recordings in the saved gallery. Never send a result or a closing curve to the new artwork.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { reduceTroops } from '../../src/replays/troop-lines.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = path.join(root, 'build/embed-gallery');
const cache = path.join(root, 'build/embed-gallery-data');
const simulator = path.join(root, 'engine/target/release/replay-sim' + (process.platform === 'win32' ? '.exe' : ''));
const api = 'https://wod-replays.moreofdots.workers.dev/replays';
const refresh = process.argv.includes('--refresh');
const data = JSON.parse(fs.readFileSync(path.join(out, 'data.js'), 'utf8').trim().slice('window.galleryData='.length, -1));
const facts = {};
const early = (troops) => troops?.map((row) => row.slice(0, Math.floor(row.length / 4)));
const cacheFor = (id) => path.join(cache, id + '.opening.json');
function cached(id) {
  if (!refresh && fs.existsSync(cacheFor(id))) {
    facts[id] = JSON.parse(fs.readFileSync(cacheFor(id)));
    return true;
  }
  return false;
}
async function read(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error('HTTP ' + response.status);
  return response;
}
// Prefer the public index to simulating the same recording twice.
const missing = new Set(data.replays.filter((r) => !r.sample && !cached(r.id)).map((r) => r.id));
try {
  for (let offset = 0; missing.size;) {
    const { replays, total } = await (await read(api + '?limit=48&offset=' + offset)).json();
    for (const r of replays)
      if (missing.has(r.id) && r.troops?.length) {
        facts[r.id] = { lines: early(r.troops) };
        missing.delete(r.id);
      }
    offset += replays.length;
    if (!replays.length || offset >= total) break;
  }
} catch (e) {
  console.warn('Replay index unavailable', e.message);
}
async function recording(id, url, draft) {
  if (!/^[a-z0-9-]+$/i.test(id) || cached(id)) return;
  const tmp = path.join(cache, id + '.opening.rep');
  try {
    const bytes = Buffer.from(await (await read(url)).arrayBuffer());
    const record = JSON.parse(bytes[0] === 31 ? gunzipSync(bytes) : bytes);
    facts[id] = { version: record.version };
    if (!fs.existsSync(simulator)) return;
    fs.writeFileSync(tmp, bytes);
    const result = execFileSync(simulator, [tmp, '--format', 'troops', '-o', '-'], {
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 16000000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let sides = early(JSON.parse(result).strength);
    if (draft) {
      const sidesByTeam = [0, 1].map((team) => draft.players.filter((p) => p.team === team).map((p) => p.side));
      sides = sidesByTeam.map((group) => sides[0].map((_, i) => group.reduce((n, j) => n + (sides[j]?.[i] || 0), 0)));
    }
    facts[id].lines = sides.map((row) => reduceTroops(row, 32));
  } catch (e) {
    console.warn('Skipping unavailable chart', id, e.message.slice(0, 180));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
for (const draft of data.drafts) await recording(draft.id, data.site + 'api/drafts/' + draft.id + '.rep', draft);
for (const id of missing) if (fs.existsSync(simulator)) await recording(id, api + '/' + id);
for (const [id, value] of Object.entries(facts)) if (value.lines?.length) fs.writeFileSync(cacheFor(id), JSON.stringify(value));
const archive = path.join(root, 'build/site/tournaments/gt3/tournament.json');
if (fs.existsSync(archive)) {
  const games = JSON.parse(fs.readFileSync(archive)).replays.filter((r) => r.match === 113);
  for (const [key, r] of [
    ['series', games[0]],
    ['game', games.find((g) => g.map === '4 City')],
  ]) {
    if (!r || !data.fields[key]) continue;
    facts[key] = {
      map: r.map,
      players: r.players,
      version: r.version,
      lines: early(r.troops),
      frames: key === 'series' ? games.reduce((n, g) => n + g.frames, 0) : r.frames,
    };
  }
}
fs.writeFileSync(path.join(out, 'match-data.js'), 'window.openings=' + JSON.stringify(facts) + ';\n');
console.log(Object.values(facts).filter((v) => v.lines?.length).length, 'opening troop charts available');
