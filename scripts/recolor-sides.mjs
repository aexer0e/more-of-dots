// Makes the unit, ship and flag artwork for sides 5 to 10 from the blue artwork, as the
// game does when a match starts: the game ships art for blue, red, purple and orange only.
// Each blue pixel keeps its shade: its blue intensity, relative to the file's main blue,
// scales the side's colour. Black, transparency and other colours are kept.
//
//   node scripts/recolor-sides.mjs            writes the missing colours
//   node scripts/recolor-sides.mjs --force    rewrites them
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { SIDE_NAMES, SIDE_RGB } from "../src/shared/sides.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FOLDERS = ["public/player-assets", "src/map-editor/assets"];
const force = process.argv.includes("--force");

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Decodes an 8-bit RGBA or RGB, non-interlaced PNG to RGBA pixels. */
export function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error("Not a PNG");
  let offset = 8, width = 0, height = 0, type = 0;
  const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const name = buffer.toString("latin1", offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (name === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      type = body[9];
      if (body[8] !== 8 || (type !== 6 && type !== 2) || body[12] !== 0) throw new Error("Unsupported PNG layout");
    } else if (name === "IDAT") data.push(body);
    else if (name === "IEND") break;
    offset += 12 + length;
  }
  const channels = type === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0, b = previous[x], c = x >= channels ? previous[x - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = (line[x] + add) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < channels; k++) pixels[(y * width + x) * 4 + k] = line[x * channels + k];
      if (channels === 3) pixels[(y * width + x) * 4 + 3] = 255;
    }
    previous = line;
  }
  return { width, height, pixels };
}

export function encodePng({ width, height, pixels }) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) pixels.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const chunk = (name, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(name, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// A pixel of the blue family: no green, and red about a fifth of its blue.
const isBlue = (r, g, b) => b > 0 && g <= 2 && Math.abs(r - b * 53 / 255) <= 3;

/** The image with its blue pixels in `rgb`, shaded as the blue was. */
export function recolor(image, rgb) {
  const { pixels } = image;
  let main = 0;
  const counts = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] && isBlue(pixels[i], pixels[i + 1], pixels[i + 2])) counts.set(pixels[i + 2], (counts.get(pixels[i + 2]) ?? 0) + 1);
  }
  for (const [blue, count] of counts) if (count > (counts.get(main) ?? 0)) main = blue;
  const out = Buffer.from(pixels);
  if (!main) return { ...image, pixels: out };
  for (let i = 0; i < out.length; i += 4) {
    if (!out[i + 3] || !isBlue(out[i], out[i + 1], out[i + 2])) continue;
    const shade = Math.min(1, out[i + 2] / main);
    for (let k = 0; k < 3; k++) out[i + k] = Math.round(rgb[k] * shade);
  }
  return { ...image, pixels: out };
}

function recolorFile(source, target, rgb) {
  if (source.endsWith(".png")) {
    fs.writeFileSync(target, encodePng(recolor(decodePng(fs.readFileSync(source)), rgb)));
    return;
  }
  // SVG artwork embeds its picture as a base64 PNG.
  const text = fs.readFileSync(source, "utf8").replace(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g, (_, data) =>
    `data:image/png;base64,${encodePng(recolor(decodePng(Buffer.from(data, "base64")), rgb)).toString("base64")}`);
  fs.writeFileSync(target, text);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let written = 0;
  for (const folder of FOLDERS) {
    const directory = path.join(root, folder);
    for (const file of fs.readdirSync(directory)) {
      if (!file.startsWith("blue_") || !/\.(png|svg)$/.test(file)) continue;
      for (let side = 4; side < SIDE_NAMES.length; side++) {
        const target = path.join(directory, `${SIDE_NAMES[side]}_${file.slice(5)}`);
        if (!force && fs.existsSync(target)) continue;
        recolorFile(path.join(directory, file), target, SIDE_RGB[side]);
        written++;
      }
    }
  }
  console.log(`Wrote ${written} files.`);
}
