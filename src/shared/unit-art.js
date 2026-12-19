import { SIDE_HEX, SIDE_NAMES } from "./sides.js";

// Use the number of sides in the layout, even if a side has no surviving units.
const LIGHT_SPRITE_SIDES = 4;
export const usesDots = (sides) => sides > LIGHT_SPRITE_SIDES;
// Live and replay frames keep each side's strength, including eliminated sides.
// The editor supplies its current team count; older recordings may only have labels.
export const frameUsesDots = (state, sides) =>
  usesDots(state.core.strength?.length || state.render?.contours?.length || sides);

// Light units use outlined markers in large lobbies. Tanks keep their game
// sprites, including their damage and ship variants, for every side.
export const dotNames = SIDE_NAMES.map((color) => 'dot_' + color);
export const startingSprite = (sides, side, type) =>
  usesDots(sides) && type !== "tank" ? dotNames[side] : SIDE_NAMES[side] + "_" + type + "_100";

// Both the PNG generator and tiny map cards use these circles, outside in.
// The white centre stays visible on dark colours even when zoomed out.
export const dotCircles = (side, heavy) => heavy
  ? [[1, "#000"], [0.78, SIDE_HEX[side]], [0.46, "#000"], [0.32, "#fff"]]
  : [[1, "#000"], [0.7, SIDE_HEX[side]]];

export function drawMiniDot(ctx, side, x, y, heavy) {
  const radius = heavy ? 3.5 : 2;
  for (const [ratio, fill] of dotCircles(side, heavy)) {
    ctx.beginPath();
    ctx.arc(x, y, radius * ratio, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

// Detailed sprite indices are shared across canvas, WebGL and replay playback.
const types = ["infantry", "tank", "motorised"];
const sprites = SIDE_NAMES.map((color) => [
  `${color}_ship`,
  `${color}_heavy_ship`,
  ...types.flatMap((type) => [100, 50, 15].map((health) => `${color}_${type}_${health}`)),
]);
const layers = sprites.flat();
export const unitArt = [...layers, ...dotNames];
const commonArt = [
  "capital", "ship_icon", "water_icon", "city_icon", "healing_icon", "forest_icon",
  ...SIDE_NAMES.map((color) => `${color}_flag`),
];
export const battlefieldArt = [...commonArt, ...unitArt];
export const replayArt = [...commonArt, ...layers];

export function unitLayer(dot, outlined, dead = false) {
  if (outlined && dot.type !== "tank") return layers.length + dot.color;
  const base = dot.color * sprites[0].length;
  if (dot.ship) return base + (dot.type === "tank" ? 1 : 0);
  const type = types.indexOf(dot.type);
  const health = dead ? 0 : dot.health / dot.max_health;
  return type < 0 ? -1 : base + 2 + type * 3 + (health > 0.5 ? 0 : health > 0.15 ? 1 : 2);
}

export const unitSprite = (dot, outlined = false, dead = false) =>
  unitArt[unitLayer(dot, outlined, dead)];

export function unitSize(dot, outlined = false) {
  const scale = dot.ship_timer > 0 ? 1 + Math.sin(dot.ship_timer / 4) / 12 : 1;
  if (dot.ship && (!outlined || dot.type === "tank")) return [36 * scale, 18 * scale];
  const size = 24 * scale;
  return [size, size];
}
