// One opening formation for editor thumbnails, shared replay cards and tournament images.
// Points are in game coordinates. The plan contains no DOM objects and runs in Node too.
import { startingTerritory, shockIndexes } from "../map-editor/lib/preview.ts";
import { frontLines } from "../player/frontline.js";
import { extract } from "../map-editor/editor/contours.js";
import { worldSize } from "./world.js";
import { startingSprite } from "./unit-art.js";
import { SIDE_NAMES } from "./sides.js";

export function replayLayout(replay, deployments, geo) {
  const map = typeof replay.map === "object" && replay.map ? replay.map : replay.custom_map;
  if (map?.infantry || map?.tanks) return map;
  const key = String(map?.path ?? replay.map ?? "")
    .replaceAll("\\", "/")
    .split("/")
    .pop()
    .toLowerCase()
    .replace(/\.png$/, "");
  if (Object.hasOwn(geo, key)) return geo[key];
  const id = key.replace(/^map/, "");
  if (!Object.hasOwn(deployments, id)) return null;
  const modes = deployments[id];
  const profile = ["experiment", "avalanche", "blitz"].includes(replay.mode) ? replay.mode : "classic";
  if (modes[profile]) return modes[profile];
  if (profile === "experiment") return modes.classic;
  if (profile === "classic" && modes.experiment) {
    const source = modes.experiment;
    return { ...source, infantry: source.infantry.map((units, side) => units.concat(source.motorised?.[side] ?? [])), motorised: [] };
  }
  return null;
}

// One even-odd fill per team keeps holes and allied boundaries consistent
// across draft thumbnails, browser shares and server-rendered cards.
export function draftFills(contours, teams, opacity = 0.56) {
  if (!teams) return [];
  return ["rgba(16,64,255," + opacity + ")", "rgba(255,16,24," + opacity + ")"].map((color, team) => ({
    color, polygons: contours.flatMap((polygons, side) => teams[side] === team ? polygons : []),
  }));
}

export function battlefieldPlan(map, width, mode, outputWidth, teams = null) {
  const [w, h] = worldSize(width);
  const sides = Math.max(map.infantry?.length || 0, map.tanks?.length || 0, map.motorised?.length || 0);
  if (!sides || sides > SIDE_NAMES.length) return null;
  const { cities = [], bridges = [], capitals = [], tanks = [] } = map;
  const infantry = Array.from({ length: sides }, (_, side) => [...(map.infantry?.[side] ?? []), ...(map.motorised?.[side] ?? [])]);
  const territory = startingTerritory({ infantry, tanks, cities }, sides, width, 1);
  let fronts = [], fills = [];
  if (territory) {
    const { owners, width: cols, height: rows } = territory;
    const contours = infantry.map((_, side) => extract(owners, side, cols, rows));
    // Match cards keep a lighter territory tint than the Past matches thumbnails.
    fills = draftFills(contours, teams, 0.16);
    const dots = infantry.flatMap((light, color) =>
      [...light, ...(tanks[color] ?? [])].map((position) => ({ position, color, health: 1 })),
    );
    // Use the player's smoothing, unit clearance and allied-border suppression.
    fronts = frontLines(contours, dots, [w, h], teams);
  }
  const pixel = w / outputWidth;
  const icons = [];
  const icon = (name, [x, y], size, ratio = 1) => icons.push({ name, x, y, w: size, h: size * ratio });
  for (const index of capitals) {
    if (cities[index]) icon("capital", cities[index], Math.max(35, 13 * pixel), 33 / 35);
  }
  for (let side = 0; side < sides; side++) {
    const light = map.infantry?.[side] ?? [];
    const shocks = mode === "experiment" && !map.motorised?.[side]?.length ? shockIndexes(light.length) : null;
    infantry[side].forEach((point, i) => {
      const type = i >= light.length || shocks?.has(i) ? "motorised" : "infantry";
      icon(startingSprite(sides, side, type), point, Math.max(24, 7 * pixel));
    });
    for (const point of tanks[side] ?? []) icon(startingSprite(sides, side, "tank"), point, Math.max(25, 10 * pixel));
  }
  return { w, h, fills, fronts, cities, bridges, icons, stroke: Math.max(3, 1.6 * pixel), radius: Math.max(9, 3.4 * pixel) };
}

const sprites = new Map();
function loadSprite(base, name) {
  const url = typeof base === "function" ? base(name) : base + "player-assets/" + name + ".png";
  if (!sprites.has(url)) {
    const image = new Image();
    image.src = url;
    const ready = image.decode().then(() => image);
    sprites.set(url, ready);
    ready.catch(() => sprites.delete(url));
  }
  return sprites.get(url);
}

export async function paintFormation(canvas, plan, base) {
  if (!plan) return;
  const { w, h, fills, fronts, cities, bridges, icons, stroke, radius } = plan;
  const textures = await Promise.all(icons.map(({ name }) => loadSprite(base, name)));
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.scale(canvas.width / w, canvas.height / h);
  for (const { color, polygons } of fills) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const polygon of polygons) {
      if (!polygon.length) continue;
      ctx.moveTo(...polygon[0]);
      for (let i = 1; i < polygon.length; i++) ctx.lineTo(...polygon[i]);
      ctx.closePath();
    }
    ctx.fill("evenodd");
  }
  const lines = (paths, color, size) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const points of paths) {
      if (!points.length) continue;
      ctx.moveTo(...points[0]);
      for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
    }
    ctx.stroke();
  };
  lines(bridges, "#643c0a", Math.max(15, stroke * 2));
  lines(fronts, "#141521", stroke);
  ctx.fillStyle = "#ffff00";
  ctx.lineWidth = stroke * 0.56;
  for (const [x, y] of cities) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  icons.forEach(({ x, y, w, h }, i) => ctx.drawImage(textures[i], x - w / 2, y - h / 2, w, h));
  ctx.restore();
}
