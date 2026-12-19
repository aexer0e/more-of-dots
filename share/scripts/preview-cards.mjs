// Build a local cache of refreshed pictures for previously published links.
// Only --publish writes to D1. It updates just the picture of each existing row.
import { getPlatformProxy } from 'wrangler';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { recording, renderMatch } from '../../scripts/render-match.mjs';
import { reduceTroops } from '../../src/replays/troop-lines.ts';
import { mapName } from '../../src/shared/preview-card.js';

const root = path.resolve(import.meta.dirname, '../..');
const cache = path.join(root, 'build', 'preview-v5');
fs.mkdirSync(cache, { recursive: true });
const api = 'https://wod-replays.moreofdots.workers.dev/replays';
const drafts = 'https://aexer0e.dev/wod-replay-player/api/drafts';
const sim = path.join(root, 'engine/target/release/replay-sim' + (process.platform === 'win32' ? '.exe' : ''));
const publish = process.argv.includes('--publish');
const sample = process.argv.includes('--sample');

async function get(url) {
  for (let n = 1; ; n++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw Error(url + ' ' + res.status);
      return res;
    } catch (e) {
      if (n === 3) throw e;
      await new Promise((resolve) => setTimeout(resolve, n * 1000));
    }
  }
}

function simulate(file, bytes) {
  fs.writeFileSync(file, bytes);
  try {
    const result = execFileSync(sim, [file, '--format', 'troops', '-o', '-'], {
      encoding: 'utf8',
      maxBuffer: 16000000,
      timeout: 30000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(result).strength.map((s) => reduceTroops(s, 64));
  } catch {
    console.warn('No chart available', path.basename(file));
    return null;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

const games = await (await get(drafts)).json();
const rows = [];
for (let offset = 0; ;) {
  const { replays, total } = await (await get(api + '?limit=48&offset=' + offset)).json();
  rows.push(...replays);
  offset += replays.length;
  if (!replays.length || offset >= total) break;
}
const jobs = [...games, ...rows].filter(
  (r) => !sample || [games[0].id, 'c0e51e4f359385c7', '90e55f82f3add4f8', 'a582cc3a4911d120'].includes(r.id),
);
console.log(jobs.length, 'pictures', publish ? 'publish' : 'render');
let proxy;
if (publish) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'share/wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  const configPath = path.join(cache, 'db.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      name: 'wod-replays-preview-maintenance',
      compatibility_date: config.compatibility_date,
      d1_databases: [{ ...config.d1_databases[0], remote: true }],
    }),
  );
  proxy = await getPlatformProxy({ configPath, persist: false });
}
let done = 0,
  failed = 0;
async function work() {
  while (jobs.length) {
    const row = jobs.shift(),
      id = row.id;
    const draft = /^[0-9a-f-]{36}$/.test(id);
    if (!draft && !/^[0-9a-f]{16}$/.test(id)) throw Error('Unexpected ID');
    const file = path.join(cache, id + '.jpg');
    try {
      if (publish) {
        if (!fs.existsSync(file + '.sent')) {
          const bytes = fs.readFileSync(file);
          if (bytes.length > 512 * 1024 || bytes.readUInt16BE() !== 0xffd8) throw Error('Invalid card');
          const sql = draft ? 'UPDATE draft_games SET card=? WHERE id=?' : 'UPDATE replays SET card=? WHERE id=?';
          const result = await proxy.env.DB.prepare(sql).bind(bytes, id).run();
          if (result.meta.changes !== 1) throw Error('Row unavailable');
          fs.writeFileSync(file + '.sent', '');
        }
      } else if (!fs.existsSync(file)) {
        const bytes = Buffer.from(await (await get(draft ? drafts + '/' + id + '.rep' : api + '/' + id)).arrayBuffer());
        const layout = recording(bytes);
        const troops = row.troops?.length ? row.troops : simulate(file + '.rep', bytes);
        const canvas = await renderMatch(layout, {
          players: row.players,
          frames: row.frames,
          troops,
          ...(draft ? { draft: row.players, label: mapName(row.label) } : {}),
        });
        fs.writeFileSync(file, canvas.toBuffer('image/jpeg', 87));
      }
      if (++done % 50 === 0) console.log(done, 'complete');
    } catch (e) {
      console.error(id, e.message.slice(0, 145));
      failed++;
    }
  }
}
try {
  await Promise.all([work(), work(), work()]);
} finally {
  await proxy?.dispose();
}
console.log({ done, failed });
if (failed) process.exitCode = 1;
