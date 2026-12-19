// A map's picture for the experiment room's map grid, with its starting units,
// cities and front line drawn over it. The front line follows the engine's territory
// rule (engine/replay-sim/src/territory.rs) on cells twice its size: each unit adds
// 5 / (1 + d²)³ to its side within 12 of the engine's 10-pixel cells, each city
// 1 / (1 + d²)² to the side of its nearest unit within 90, and the strongest side
// holds a cell (the later side on a tie).

import { drawMiniDot, usesDots, startingSprite } from "../shared/unit-art.js";
import { sidePalette } from "../shared/sides.js";

const WIDTH = 240;
const COLORS = sidePalette(["#1e3cff", "#ff1e1e", "#9c00bb", "#ff8c1e"]);
const CELL = 20;

const cache = new Map();
const tanks = new Map();

function image(src) {
  return new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error(`Cannot load ${src}`));
    element.src = src;
  });
}

/** Which side holds each CELL-pixel cell at the start, x-major. */
export function startingGround(layout, [mapWidth, mapHeight]) {
  const width = Math.ceil(mapWidth / CELL),
    height = Math.ceil(mapHeight / CELL),
    sides = layout.infantry.length,
    influence = Array.from({ length: sides }, () => new Float32Array(width * height)),
    scale = CELL / 10;
  const units = [];
  for (let side = 0; side < sides; side++) for (const list of [layout.infantry, layout.tanks]) for (const point of list?.[side] || []) units.push([side, point]);
  const add = (side, [x, y], radius, power, strength) => {
    const cx = x / CELL,
      cy = y / CELL,
      reach = Math.ceil(radius / scale);
    for (let gx = Math.max(0, Math.floor(cx - reach)); gx <= Math.min(width - 1, Math.ceil(cx + reach)); gx++)
      for (let gy = Math.max(0, Math.floor(cy - reach)); gy <= Math.min(height - 1, Math.ceil(cy + reach)); gy++) {
        const d2 = ((gx + 0.5 - cx) * scale) ** 2 + ((gy + 0.5 - cy) * scale) ** 2;
        if (d2 <= radius * radius) influence[side][gx * height + gy] += strength / (1 + d2 ** power);
      }
  };
  for (const [side, point] of units) add(side, point, 12, 3, 5);
  for (const city of layout.cities || []) {
    let best = null;
    for (const [side, point] of units) {
      const d = (point[0] - city[0]) ** 2 + (point[1] - city[1]) ** 2;
      if (!best || d < best.d) best = { d, side };
    }
    if (best) add(best.side, city, 90, 2, 1);
  }
  const owner = new Uint8Array(width * height);
  for (let i = 0; i < owner.length; i++) {
    let max = influence[0][i];
    for (let side = 1; side < sides; side++) if (influence[side][i] >= max) (max = influence[side][i]), (owner[i] = side);
  }
  return { width, height, owner };
}

/** The picture of `map` (see officialMaps in catalog.js) as a data URL, made once. */
export function mapThumbnail(map, base) {
  if (!cache.has(map.id))
    cache.set(
      map.id,
      image(new URL(`maps/${map.path}`, base).href).then(async (picture) => {
        // The game shows a 960-pixel picture on a 1600x900 battlefield, the free-for-all
        // maps' 3840-pixel pictures at their own size, and any other on 1920x1080.
        const size = picture.naturalWidth === 960 ? [1600, 900] : picture.naturalWidth >= 3840 ? [picture.naturalWidth, picture.naturalHeight] : [1920, 1080],
          k = WIDTH / size[0],
          canvas = document.createElement("canvas");
        canvas.width = WIDTH;
        canvas.height = Math.round(size[1] * k);
        const context = canvas.getContext("2d");
        context.drawImage(picture, 0, 0, canvas.width, canvas.height);
        const layout = map.layout,
          ground = startingGround(layout, size);
        // The front line: every edge between cells of different sides.
        context.strokeStyle = "rgba(0, 0, 0, 0.85)";
        context.lineWidth = 1.5;
        context.beginPath();
        const at = (x, y) => ground.owner[x * ground.height + y];
        for (let x = 0; x < ground.width; x++)
          for (let y = 0; y < ground.height; y++) {
            if (x + 1 < ground.width && at(x, y) !== at(x + 1, y)) {
              context.moveTo((x + 1) * CELL * k, y * CELL * k);
              context.lineTo((x + 1) * CELL * k, (y + 1) * CELL * k);
            }
            if (y + 1 < ground.height && at(x, y) !== at(x, y + 1)) {
              context.moveTo(x * CELL * k, (y + 1) * CELL * k);
              context.lineTo((x + 1) * CELL * k, (y + 1) * CELL * k);
            }
          }
        context.stroke();
        context.fillStyle = "#ffff00";
        context.strokeStyle = "rgba(0, 0, 0, 0.6)";
        context.lineWidth = 0.75;
        for (const [x, y] of layout.cities || []) {
          context.beginPath();
          context.arc(x * k, y * k, 2.6, 0, Math.PI * 2);
          context.fill();
          context.stroke();
        }
        const outlined = usesDots(layout.infantry.length);
        for (let side = 0; side < layout.infantry.length; side++) {
          let tank;
          if (layout.tanks?.[side]?.length) {
            const url = new URL('player-assets/' + startingSprite(layout.infantry.length, side, 'tank') + '.png', base).href;
            if (!tanks.has(url)) tanks.set(url, image(url));
            tank = await tanks.get(url);
          }
          context.fillStyle = COLORS[side];
          for (const list of [layout.infantry, layout.tanks])
            for (const [x, y] of list?.[side] || []) {
              if (list === layout.tanks) {
                context.drawImage(tank, x * k - 3.5, y * k - 3.5, 7, 7);
                continue;
              }
              if (outlined) {
                drawMiniDot(context, side, x * k, y * k, false);
                continue;
              }
              context.beginPath();
              context.arc(x * k, y * k, 1.5, 0, Math.PI * 2);
              context.fill();
            }
        }
        return canvas.toDataURL();
      }),
    );
  return cache.get(map.id);
}
