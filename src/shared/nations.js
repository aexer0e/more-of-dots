// Names a Nations (world mode) map by where it lies on the campaign's world map.
// The desktop app (src-tauri/src/nations.rs), the site and the share worker all name
// maps this way, so the same replay has the same name everywhere.
//
// The game cuts every Nations map from the 1920x1080 world map (public/nations/
// world_map.png): a 128x72 piece that starts on an 8-pixel step, drawn at 960x540.
// It keeps the world's coasts, rivers and mountains and adds its own lakes, forests,
// snow and sand, so a map is found by its water and mountains alone. The world is a
// grid of 26 by 26 cells, a little more than half a map wide and tall, columns A to Z
// from the west and rows 1 to 26 from the north, and a map is named by the cell its
// centre falls in: "Nations F15".
import { WORLD_TERRAIN } from "./nations-world.js";

/** The world map's size, and the size of a Nations map cut from it. */
export const WORLD_WIDTH = 1920;
export const WORLD_HEIGHT = 1080;
export const PIECE_WIDTH = 128;
export const PIECE_HEIGHT = 72;
/** The world map in blocks of BLOCK pixels; the game starts a map on a block. */
export const BLOCK = 8;
export const GRID = 26;

const COLUMNS = WORLD_WIDTH / BLOCK; // 240
const ROWS = WORLD_HEIGHT / BLOCK; // 135
const PIECE_COLUMNS = PIECE_WIDTH / BLOCK; // 16
const PIECE_ROWS = PIECE_HEIGHT / BLOCK; // 9
const PLACES_X = COLUMNS - PIECE_COLUMNS + 1; // 225
const PLACES_Y = ROWS - PIECE_ROWS + 1; // 127
// A map is sampled on a grid of 240 by 135 points, 15 by 15 to each block.
const SAMPLES = 15;
// The places the block search hands to the pixel check, at least this many blocks apart.
const CANDIDATES = 6;
const APART = 2;
// The pixel check moves a candidate by up to this many pixels: older versions of the
// game do not always start a map on a block.
const SHIFT = 8;

/** The terrain a pixel shows, as the locator tells it apart: 1 water, 2 mountain, 0 anything else. */
export function terrainOf(r, g, b) {
  if (b >= 200 && r < 100 && g >= 120 && g <= 190) return 1;
  const high = Math.max(r, g, b);
  if (high - Math.min(r, g, b) <= 12 && r >= 90 && r <= 160) return 2;
  return 0;
}

/** The terrain of every pixel of an image, as terrainOf tells it. */
export function terrainOfImage(pixels, width, height, channels) {
  const terrain = new Uint8Array(width * height);
  for (let i = 0; i < terrain.length; i++) terrain[i] = terrainOf(pixels[i * channels], pixels[i * channels + 1], pixels[i * channels + 2]);
  return terrain;
}

/**
 * The world as the locator uses it: the terrain of every pixel; its outlines (1 on a
 * water pixel beside one that is not water, 2 on every mountain pixel); and per 8x8
 * block its water (high four bits) and mountains (low four bits), each rounded to a
 * count out of 15, with a summed-area table of those counts. Built from the terrain
 * alone, so the site, the worker and the desktop app (src-tauri/src/nations.rs) build
 * the same world.
 */
export function worldOf(terrain) {
  const outline = new Uint8Array(terrain.length);
  for (let y = 0; y < WORLD_HEIGHT; y++) {
    for (let x = 0; x < WORLD_WIDTH; x++) {
      const at = y * WORLD_WIDTH + x;
      if (terrain[at] === 2) outline[at] = 2;
      else if (terrain[at] === 1) {
        const dry = (x > 0 && terrain[at - 1] !== 1) || (x < WORLD_WIDTH - 1 && terrain[at + 1] !== 1)
          || (y > 0 && terrain[at - WORLD_WIDTH] !== 1) || (y < WORLD_HEIGHT - 1 && terrain[at + WORLD_WIDTH] !== 1);
        if (dry) outline[at] = 1;
      }
    }
  }
  const blocks = new Uint8Array(COLUMNS * ROWS);
  for (let by = 0; by < ROWS; by++) {
    for (let bx = 0; bx < COLUMNS; bx++) {
      let water = 0, mountain = 0;
      for (let y = by * BLOCK; y < (by + 1) * BLOCK; y++) {
        for (let x = bx * BLOCK; x < (bx + 1) * BLOCK; x++) {
          const value = terrain[y * WORLD_WIDTH + x];
          if (value === 1) water++;
          else if (value === 2) mountain++;
        }
      }
      const scale = (count) => Math.floor((count * 15 + (BLOCK * BLOCK) / 2) / (BLOCK * BLOCK));
      blocks[by * COLUMNS + bx] = (scale(water) << 4) | scale(mountain);
    }
  }
  const stride = COLUMNS + 1;
  const totals = new Int32Array(stride * (ROWS + 1));
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLUMNS; x++) {
      const value = blocks[y * COLUMNS + x];
      totals[(y + 1) * stride + x + 1] = (value >> 4) + (value & 15)
        + totals[y * stride + x + 1] + totals[(y + 1) * stride + x] - totals[y * stride + x];
    }
  }
  return { terrain, outline, blocks, totals };
}

let loaded = null;
/** The world, read once from src/shared/nations-world.js (deflated terrain, base64). */
export function loadWorld() {
  loaded ??= (async () => {
    const binary = atob(WORLD_TERRAIN);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
    const terrain = new Uint8Array(await new Response(stream).arrayBuffer());
    if (terrain.length !== WORLD_WIDTH * WORLD_HEIGHT) throw new Error("The world's terrain is damaged.");
    return worldOf(terrain);
  })();
  return loaded;
}

/**
 * Where a map fits the world best, and how well: `{ x, y, cell, kept, outline, flooded,
 * land }`. `outline` counts the world's outlines under the map (its coasts and banks,
 * and its mountains) and `kept` those the map has too, within a pixel for water and two
 * for mountains (the game draws mountains a little smaller); `land` counts the world's
 * plain land under the map and `flooded` the part of it the map shows as water. Null
 * for a map with no water or mountains. `pixels` are the map's pixels, `channels` bytes
 * each (RGB or RGBA).
 */
export function fit(pixels, width, height, channels, world) {
  if (!(width > 0 && height > 0) || pixels.length < width * height * channels) return null;
  const { terrain, outline, blocks, totals } = world;
  // The map at the world's resolution, one sample per world pixel.
  const sample = new Uint8Array(PIECE_WIDTH * PIECE_HEIGHT);
  let mapCount = 0;
  for (let j = 0; j < PIECE_HEIGHT; j++) {
    const y = Math.floor(((2 * j + 1) * height) / (2 * PIECE_HEIGHT));
    for (let i = 0; i < PIECE_WIDTH; i++) {
      const x = Math.floor(((2 * i + 1) * width) / (2 * PIECE_WIDTH));
      const at = (y * width + x) * channels;
      const value = terrainOf(pixels[at], pixels[at + 1], pixels[at + 2]);
      sample[j * PIECE_WIDTH + i] = value;
      if (value) mapCount++;
    }
  }
  if (!mapCount) return null;
  // What lies near each sample, as bits: 1 water within one pixel, 2 mountain within
  // one pixel (`close`) or two (`wide`).
  const close = new Uint8Array(sample.length), wide = new Uint8Array(sample.length);
  for (let j = 0; j < PIECE_HEIGHT; j++) {
    for (let i = 0; i < PIECE_WIDTH; i++) {
      let one = 0, two = 0;
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          const y = j + dj, x = i + di;
          if (y < 0 || y >= PIECE_HEIGHT || x < 0 || x >= PIECE_WIDTH) continue;
          const value = sample[y * PIECE_WIDTH + x];
          two |= value;
          if (dj >= -1 && dj <= 1 && di >= -1 && di <= 1) one |= value;
        }
      }
      close[j * PIECE_WIDTH + i] = one;
      wide[j * PIECE_WIDTH + i] = (one & 1) | (two & 2);
    }
  }
  // First, every place on a block is scored by the water and mountains it shares with
  // the map in each block, out of all either one has (the weighted Jaccard index). Only
  // blocks where the map has water or mountains can share any, and the world's under a
  // place come from the summed-area table: either = world + map - shared.
  const sampleWater = new Int32Array(PIECE_COLUMNS * PIECE_ROWS);
  const sampleMountain = new Int32Array(PIECE_COLUMNS * PIECE_ROWS);
  for (let sy = 0; sy < PIECE_ROWS * SAMPLES; sy++) {
    const y = Math.floor(((2 * sy + 1) * height) / (2 * PIECE_ROWS * SAMPLES));
    for (let sx = 0; sx < PIECE_COLUMNS * SAMPLES; sx++) {
      const x = Math.floor(((2 * sx + 1) * width) / (2 * PIECE_COLUMNS * SAMPLES));
      const at = (y * width + x) * channels;
      const value = terrainOf(pixels[at], pixels[at + 1], pixels[at + 2]);
      const block = Math.floor(sy / SAMPLES) * PIECE_COLUMNS + Math.floor(sx / SAMPLES);
      if (value === 1) sampleWater[block]++;
      else if (value === 2) sampleMountain[block]++;
    }
  }
  const wet = [], rocky = [];
  let blockTotal = 0;
  for (let block = 0; block < sampleWater.length; block++) {
    const offset = Math.floor(block / PIECE_COLUMNS) * COLUMNS + (block % PIECE_COLUMNS);
    if (sampleWater[block]) wet.push(offset, sampleWater[block]);
    if (sampleMountain[block]) rocky.push(offset, sampleMountain[block]);
    blockTotal += sampleWater[block] + sampleMountain[block];
  }
  const shared = new Int32Array(PLACES_X * PLACES_Y);
  const either = new Int32Array(PLACES_X * PLACES_Y);
  const stride = COLUMNS + 1;
  for (let py = 0; py < PLACES_Y; py++) {
    for (let px = 0; px < PLACES_X; px++) {
      const corner = py * COLUMNS + px;
      let inter = 0;
      for (let i = 0; i < wet.length; i += 2) inter += Math.min((blocks[corner + wet[i]] >> 4) * SAMPLES, wet[i + 1]);
      for (let i = 0; i < rocky.length; i += 2) inter += Math.min((blocks[corner + rocky[i]] & 15) * SAMPLES, rocky[i + 1]);
      const under = (totals[(py + PIECE_ROWS) * stride + px + PIECE_COLUMNS] - totals[py * stride + px + PIECE_COLUMNS]
        - totals[(py + PIECE_ROWS) * stride + px] + totals[py * stride + px]) * SAMPLES;
      const place = py * PLACES_X + px;
      shared[place] = inter;
      either[place] = under + blockTotal - inter;
    }
  }
  // The best few places, a few blocks apart, are then checked pixel by pixel.
  const better = (a, b) => b < 0 || shared[a] * either[b] > shared[b] * either[a];
  const picked = [];
  for (let n = 0; n < CANDIDATES; n++) {
    let best = -1;
    for (let place = 0; place < shared.length; place++) {
      if (!either[place] || !better(place, best)) continue;
      const px = place % PLACES_X, py = Math.floor(place / PLACES_X);
      if (picked.some((other) => Math.abs((other % PLACES_X) - px) <= APART && Math.abs(Math.floor(other / PLACES_X) - py) <= APART)) continue;
      best = place;
    }
    if (best < 0) break;
    picked.push(best);
  }
  // A place's pixel score: the world's water and mountains the map has within a pixel,
  // with the map's own, out of both (the Dice coefficient), compared without dividing.
  const score = (x, y) => {
    let alike = 0, count = 0;
    for (let j = 0; j < PIECE_HEIGHT; j++) {
      const row = (y + j) * WORLD_WIDTH + x;
      for (let i = 0; i < PIECE_WIDTH; i++) {
        const value = terrain[row + i];
        if (!value) continue;
        count++;
        if (close[j * PIECE_WIDTH + i] & value) alike++;
      }
    }
    return { x, y, shared: alike, world: count, map: mapCount };
  };
  const fitter = (a, b) => !b || a.shared * (b.world + b.map) > b.shared * (a.world + a.map);
  let found = null;
  for (const place of picked) {
    const cx = (place % PLACES_X) * BLOCK, cy = Math.floor(place / PLACES_X) * BLOCK;
    const within = (x, y) => x >= 0 && y >= 0 && x <= WORLD_WIDTH - PIECE_WIDTH && y <= WORLD_HEIGHT - PIECE_HEIGHT;
    let best = null;
    for (let y = cy - SHIFT; y <= cy + SHIFT; y += 2)
      for (let x = cx - SHIFT; x <= cx + SHIFT; x += 2) if (within(x, y)) { const s = score(x, y); if (fitter(s, best)) best = s; }
    const coarse = best;
    for (let y = coarse.y - 1; y <= coarse.y + 1; y++)
      for (let x = coarse.x - 1; x <= coarse.x + 1; x++) if (within(x, y) && (x !== coarse.x || y !== coarse.y)) { const s = score(x, y); if (fitter(s, best)) best = s; }
    if (fitter(best, found)) found = best;
  }
  if (!found) return null;
  // How much of the world's outlines the map keeps there, and how much land it floods.
  let kept = 0, count = 0, land = 0, flooded = 0;
  for (let j = 0; j < PIECE_HEIGHT; j++) {
    const row = (found.y + j) * WORLD_WIDTH + found.x;
    for (let i = 0; i < PIECE_WIDTH; i++) {
      const value = outline[row + i];
      if (value) {
        count++;
        if (wide[j * PIECE_WIDTH + i] & value) kept++;
      }
      if (!terrain[row + i]) {
        land++;
        if (sample[j * PIECE_WIDTH + i] === 1) flooded++;
      }
    }
  }
  return { x: found.x, y: found.y, cell: cellAt(found.x + PIECE_WIDTH / 2, found.y + PIECE_HEIGHT / 2), kept, outline: count, flooded, land };
}

/**
 * Whether a fit shows a map cut from the world. The game keeps the world's coasts,
 * rivers and mountains, so nearly all of the world's outlines under the map are on it
 * too, and it adds only small lakes, so little of the world's land is water on it. A
 * map of plain land cannot be told apart, so the world must have some outlines there.
 * `known` is for a replay that says it is a Nations game (mode "world"), which needs
 * only to be placed; any other map must fit closely to count as a Nations map, as the
 * game's random maps look much the same.
 */
export function fromWorld(found, known) {
  if (!found || found.outline < MIN_OUTLINE || found.flooded * 4 > found.land) return false;
  return found.kept * 100 >= found.outline * (known ? KEPT_KNOWN : KEPT);
}
const MIN_OUTLINE = 150;
const KEPT = 90;
const KEPT_KNOWN = 75;

/**
 * Where a map lies on the world map: `{ x, y, cell }` in world pixels, or null when it
 * was not cut from the world or cannot be told apart from plain land. `known`: the
 * replay says it is a Nations game.
 */
export function locate(pixels, width, height, channels, world, known = true) {
  const found = fit(pixels, width, height, channels, world);
  return fromWorld(found, known) ? { x: found.x, y: found.y, cell: found.cell } : null;
}

/** The grid cell of a point on the world map, such as "F15": column A to Z, row 1 to 26. */
export function cellAt(x, y) {
  const column = Math.min(GRID - 1, Math.max(0, Math.floor((x * GRID) / WORLD_WIDTH)));
  const row = Math.min(GRID - 1, Math.max(0, Math.floor((y * GRID) / WORLD_HEIGHT)));
  return `${String.fromCharCode(65 + column)}${row + 1}`;
}

/** A Nations map's key and label: "nations:F15" and "Nations F15". */
export const nationsKey = (cell) => `nations:${cell}`;
export const nationsLabel = (cell) => `Nations ${cell}`;

/**
 * The start of the Nations map keys a search names, as the desktop app's search finds
 * them in "Nations F15": "Nations F15" or "F15" give "nations:F15", "Nations F" gives
 * "nations:F", and "nat" up to "nations" give "nations:". Null for any other text.
 */
export function nationsKeyPrefix(text) {
  const query = (text ?? "").trim();
  const named = /^nations?\s+([a-z])(\d{0,2})$/i.exec(query) ?? /^([a-z])(\d{1,2})$/i.exec(query);
  if (named) return `nations:${named[1].toUpperCase()}${named[2]}`;
  return query.length >= 3 && "nations".startsWith(query.toLowerCase()) ? "nations:" : null;
}

/** The game's mode for Nations games. */
export const NATIONS_MODE = "world";

/**
 * Decodes a PNG: `{ width, height, channels, pixels }` with 8 bits a channel, or null
 * for a PNG this does not read (interlaced or not 8 bits a channel).
 */
export async function decodePng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || signature.some((value, i) => bytes[i] !== value)) return null;
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0, palette = null;
  const data = [];
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (name === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      depth = body[8];
      type = body[9];
      interlace = body[12];
    } else if (name === "PLTE") palette = body;
    else if (name === "IDAT") data.push(body);
    else if (name === "IEND") break;
    at += 12 + length;
  }
  const channelsOf = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!channelsOf || depth !== 8 || interlace !== 0 || !width || !height || width * height > 1 << 24) return null;
  if (type === 3 && !palette) return null;
  let raw;
  try {
    const stream = new Blob(data).stream().pipeThrough(new DecompressionStream("deflate"));
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
  const stride = width * channelsOf;
  if (raw.length < (stride + 1) * height) return null;
  const rows = new Uint8Array(stride * height);
  const bpp = channelsOf;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const source = y * (stride + 1) + 1;
    const out = y * stride;
    const up = out - stride;
    rows.set(raw.subarray(source, source + stride), out);
    if (filter === 0) continue;
    if (filter === 1) {
      for (let i = bpp; i < stride; i++) rows[out + i] = (rows[out + i] + rows[out + i - bpp]) & 255;
    } else if (filter === 2) {
      if (y > 0) for (let i = 0; i < stride; i++) rows[out + i] = (rows[out + i] + rows[up + i]) & 255;
    } else if (filter === 3) {
      for (let i = 0; i < stride; i++) {
        const left = i >= bpp ? rows[out + i - bpp] : 0;
        rows[out + i] = (rows[out + i] + ((left + (y > 0 ? rows[up + i] : 0)) >> 1)) & 255;
      }
    } else if (filter === 4) {
      for (let i = 0; i < stride; i++) {
        const left = i >= bpp ? rows[out + i - bpp] : 0;
        const above = y > 0 ? rows[up + i] : 0;
        const corner = y > 0 && i >= bpp ? rows[up + i - bpp] : 0;
        const pa = Math.abs(above - corner), pb = Math.abs(left - corner), pc = Math.abs(left + above - 2 * corner);
        rows[out + i] = (rows[out + i] + (pa <= pb && pa <= pc ? left : pb <= pc ? above : corner)) & 255;
      }
    } else return null;
  }
  // Every image is given as RGB or RGBA.
  if (type === 2 || type === 6) return { width, height, channels: channelsOf, pixels: rows };
  const pixels = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    if (type === 3) pixels.set(palette.subarray(rows[i] * 3, rows[i] * 3 + 3), i * 3);
    else pixels.fill(rows[i * channelsOf], i * 3, i * 3 + 3);
  }
  return { width, height, channels: 3, pixels };
}

/**
 * The grid cell of a map's PNG, or null when it cannot be placed. `known`: the replay
 * says it is a Nations game; otherwise the map must fit closely (see fromWorld).
 */
export async function nationCell(png, known = true) {
  const image = await decodePng(png);
  return image ? locate(image.pixels, image.width, image.height, image.channels, await loadWorld(), known)?.cell ?? null : null;
}

/**
 * Whether a replay is a Nations game: it says so (mode "world"), or it is from a version
 * of the game that saved no mode (before 1.4) and its map is one the game made rather
 * than one drawn in the map editor. The editor saves a "version" with its maps; the
 * maps the game makes have none, and carry their own "mode". `map` is the replay's map
 * object, the one holding its picture.
 */
export function isNationsGame(mode, map) {
  if (mode === NATIONS_MODE) return true;
  if (mode !== undefined && mode !== null) return false;
  return !!map && typeof map === "object" && !Object.hasOwn(map, "version") && Object.hasOwn(map, "mode");
}
