import { SIDE_HEX, SIDE_NAMES } from "./sides.js";

// Use the number of sides in the layout, even if a side has no surviving units.
const SPRITE_SIDES = 4;
export const usesDots = (sides) => sides > SPRITE_SIDES;
// Live and replay frames keep each side's strength, including eliminated sides.
// The editor supplies its current team count; older recordings may only have labels.
export const frameUsesDots = (state, sides) =>
  usesDots(state.core.strength?.length || state.render?.contours?.length || sides);

export const dotNames = SIDE_NAMES.map((color) => `dot_${color}`);
export const startingSprite = (sides, side, type) =>
  usesDots(sides) ? dotNames[side] : `${SIDE_NAMES[side]}_${type}_100`;

// Match the 24-unit diameter and roughly 3.6-unit black rim of the full-size dots.
export const DOT_INNER_RATIO = 0.7;
export function drawMiniDot(ctx, side, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = "#000";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, radius * DOT_INNER_RATIO, 0, Math.PI * 2);
  ctx.fillStyle = SIDE_HEX[side];
  ctx.fill();
}

// The same index selects a canvas sprite, a WebGL texture layer and a replay image.
const types = ["infantry", "tank", "motorised"];
const layers = SIDE_NAMES.slice(0, SPRITE_SIDES).flatMap((color) => [
  `${color}_ship`,
  `${color}_heavy_ship`,
  ...types.flatMap((type) => [100, 50, 15].map((health) => `${color}_${type}_${health}`)),
]);
export const unitArt = [...layers, ...dotNames];
export const battlefieldArt = [
  "capital", "ship_icon", "water_icon", "city_icon", "healing_icon", "forest_icon",
  ...SIDE_NAMES.map((color) => `${color}_flag`), ...unitArt,
];

export function unitLayer(dot, outlined, dead = false) {
  if (outlined) return layers.length + dot.color;
  const base = dot.color * (2 + types.length * 3);
  if (dot.ship) return base + (dot.type === "tank" ? 1 : 0);
  const type = types.indexOf(dot.type);
  const health = dead ? 0 : dot.health / dot.max_health;
  return type < 0 ? -1 : base + 2 + type * 3 + (health > 0.5 ? 0 : health > 0.15 ? 1 : 2);
}

export const unitSprite = (dot, outlined, dead = false) => unitArt[unitLayer(dot, outlined, dead)];

export function unitSize(dot, outlined) {
  const scale = dot.ship_timer > 0 ? 1 + Math.sin(dot.ship_timer / 4) / 12 : 1;
  return dot.ship && !outlined ? [36 * scale, 18 * scale] : [24 * scale, 24 * scale];
}
