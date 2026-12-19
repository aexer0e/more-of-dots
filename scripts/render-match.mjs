import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { battlefieldPicture } from './battlefield-picture.mjs';
import { drawMatch, matchFacts } from '../src/shared/preview-card.js';
import { replayLayout } from '../src/shared/battlefield.js';
import deployments from '../engine/maps/deployments.json' with { type: 'json' };
import geo from '../engine/maps/geo.json' with { type: 'json' };

for (const weight of [500, 700]) {
  GlobalFonts.registerFromPath(fileURLToPath(new URL('./og/Inter-' + weight + '.ttf', import.meta.url)), 'Inter Card');
}

export function recording(bytes) {
  const raw = JSON.parse(bytes[0] === 31 ? gunzipSync(bytes) : bytes);
  const map = replayLayout(raw, deployments, geo);
  const ref = raw.map?.path ?? (typeof raw.map === 'object' ? null : raw.map);
  return { map, mode: raw.mode, ref, version: raw.version };
}

export function terrainFor(map) {
  if (map?.map_surface) return Buffer.from(map.map_surface, 'base64');
  const key = String(map?.path).toLowerCase().replaceAll('\\', '/');
  if (!/^assets\/[a-z_]+\/[a-z0-9_]+\.png$/.test(key)) return null;
  for (const name of ['Assets/' + key.slice(7), key.split('/').pop()]) {
    const file = new URL('../engine/maps/' + name, import.meta.url);
    if (fs.existsSync(file)) return fs.readFileSync(file);
  }
  return null;
}

export async function renderMatch(layout, details, terrain = terrainFor(layout.map)) {
  if (!terrain) throw Error('Missing terrain for ' + layout.ref);
  const teams = details.draft && [];
  if (teams) for (const p of details.draft) teams[p.side] = p.team;
  const image = await loadImage(layout.map ? battlefieldPicture(terrain, layout.map, layout.mode, teams) : terrain);
  const canvas = createCanvas(1200, 630);
  drawMatch(canvas.getContext('2d'), image, matchFacts({ ...details, version: details.version || layout.version }, layout));
  return canvas;
}
