import { drawStatGraphs } from "./stats-graph.js";
import { SIDE_NAMES, SIDE_RGB } from "../shared/sides.js";

export const displayOptions = [
  ["orders", "Orders", true],
  ["health", "Health", true],
  ["morale", "Morale", true],
  ["flags", "City flags", true],
  ["icons", "Status icons", true],
  ["stats", "Stats", true],
  ["produce", "City connections", false],
  ["players", "Player names", true],
  ["graphs", "Stat graphs", false],
];
// Use one shortcut order for both the keyboard and the layer buttons.
// Draft shading belongs to the current replay, never the saved layer options.
export function replayLayers(draft) {
  const layers = displayOptions.slice();
  if (draft) {
    [layers[4], layers[5]] = [layers[5], layers[4]];
    layers.push(["draftShading", "Team shading"]);
  }
  return layers.map(([name, label], index) => ({ name, label, key: String((index + 1) % 10) }));
}

export const teamColors = SIDE_NAMES;
const rgb = SIDE_RGB;
export function iconFor(dot) {
  if (dot.ship_timer > 0) return ["ship_icon", [32, 26]];
  if (dot.water_timer > 0) return ["water_icon", [32, 31]];
  if (dot.in_city) return ["city_icon", [36, 34]];
  if (dot.healing) return ["healing_icon", [32, 31]];
  if (dot.type === "tank" && dot.zrtyqz === "forest")
    return ["forest_icon", [32, 36]];
  return null;
}
export function drawBars(renderer, dot, options) {
  barRects(dot, options, (x1, y1, x2, y2, color) =>
    renderer.polygon(
      [
        [x1, y1],
        [x1, y2],
        [x2, y2],
        [x2, y1],
      ],
      color,
    ),
  );
}
/** A unit's health and morale bars as rectangles, in drawing order:
 * `rect(x1, y1, x2, y2, color)` for each. */
export function barRects(dot, options, rect) {
  if (!options.health && !options.morale) return;
  const [x, y] = dot.position,
    both = options.health && options.morale;
  const top = y - (both ? 22.8 : 20.8),
    bottom = y - (both ? 10.8 : 12.8);
  rect(x - 14.4, top, x + 14.4, bottom, [0, 0, 0, 1]);
  rect(x - 12, top + 2, x + 12, bottom - 2, [0.3, 0.3, 0.3, 1]);
  if (options.morale)
    rect(
      x - 12,
      bottom - 6,
      x - 12 + (24 * Math.max(0, dot.morale)) / 100,
      bottom - 2,
      [0, 1, 0.94, 1],
    );
  if (options.health) {
    const fraction = dot.health / dot.max_health;
    rect(
      x - 12,
      top + 2,
      x - 12 + 24 * fraction,
      top + 6,
      fraction > 0.5
        ? [0, 1, 0, 1]
        : fraction > 0.15
          ? [1, 1, 0, 1]
          : [1, 0.498, 0.314, 1],
    );
  }
}
// Territory is held in cells of this many map pixels.
const CELL = 10;
/** Where a city is taken from: the centre of the territory cell that holds the
 * city's position, whose owner owns the city (engine/replay-sim/src/territory.rs). */
export function captureCentre([x, y]) {
  return [x, y].map((value) => Math.trunc(value / CELL) * CELL + CELL / 2);
}
export const flagSize = [21, 27];
// The pole is the left 12 of the flag image's 103 pixels.
const poleCentre = (6 / 103) * flagSize[0];
/** The middle of a city's flag, placed so that the bottom of its pole stands on
 * the city's capture centre. Kept in step with flag_position in
 * engine/replay-sim/src/frame_draws.rs, which draws videos. */
export function flagPosition(city) {
  const [x, y] = captureCentre(city);
  return [x + flagSize[0] / 2 - poleCentre, y - flagSize[1] / 2];
}
export function drawProduction(renderer, state) {
  const economy = state.core.economy?.fields || {},
    cities = state.core.city_positions || [];
  const groupsBySide = economy.city_enc?.length
    ? economy.city_enc
    : (economy.industrial_zone || []).map((indices) => [indices]);
  for (const [side, groups] of groupsBySide.entries())
    for (const group of groups) {
      const indices = group.filter((index) =>
        (economy.industrial_zone?.[side] || []).includes(index),
      );
      if (indices.length === 1)
        renderer.circle(cities[indices[0]], 10, [0.2, 0.2, 0.2, 0.8]);
      for (let i = 0; i < indices.length; i++)
        for (let j = i + 1; j < indices.length; j++)
          renderer.line(
            [cities[indices[i]], cities[indices[j]]],
            [0.2, 0.2, 0.2, 0.8],
            10,
            2,
          );
    }
}
/** The game's short numbers: three significant digits with k or M, as 304k, 54.9k, 1.70k. */
export function compact(value) {
  const v = Math.max(0, value || 0);
  if (v < 1000) return String(Math.round(v));
  for (const [unit, size] of [["M", 1e6], ["k", 1e3]]) {
    if (v < size) continue;
    const scaled = v / size,
      digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2,
      text = scaled.toFixed(digits);
    // 999.5k rounds up to the next unit.
    if (unit === "k" && Number(text) >= 1000) return `${(v / 1e6).toFixed(2)}M`;
    return `${text}${unit}`;
  }
}

/** The label lines of a side, in 1920 by 1080 HUD pixels from its territory centre.
 * Kept in step with frame_draws.rs (territory_labels). */
export const LABEL = {
  name: { y: -57, size: 48, step: 46 },
  troops: { y: 0, size: 64, icon: "swords_icon", iconSize: [52, 50] },
  funds: { y: 53, size: 40, icon: "coin_icon", iconSize: [32, 32] },
  casualties: { y: 89, size: 40, icon: "cross_icon", iconSize: [30, 30] },
};

/** A side's text lines for the territory label: troops, funds with income, casualties. */
export function labelLines(state, side) {
  const economy = state.core.economy?.fields || {},
    income = economy.zasdxz?.[side]?.[0] || 0,
    funds = Math.round(economy.zrtyz?.[side] || 0);
  return {
    troops: compact((state.core.strength?.[side] || 0) * 100),
    funds: `${funds} (${income < 0 ? "-" : "+"}${Math.abs(Math.round(income))})`,
    casualties: compact((state.core.troop_casualties?.[side] || 0) * 100),
  };
}

/** Each side's name and stats at the centre of its territory, as the game draws them
 * since 1.5.1, for every side that still has units. `labels` are the static record's name images ({ key, size, side, slot }). */
export function drawTerritoryLabels(renderer, state, mapSize, options, labels = []) {
  const [mw, mh] = mapSize,
    unit = mw / 1920,
    centres = state.core.centres || [];
  const alive = new Set(state.dots.filter((dot) => dot?.health > 0).map((dot) => dot.color));
  for (const [side, centre] of centres.entries()) {
    // A side without units is out of the match; its cities may still hold territory.
    if (!centre || !alive.has(side)) continue;
    const [cx, cy] = centre,
      color = rgb[side] || [200, 200, 200],
      at = (y) => [cx / mw, 1 - (cy + y * unit) / mh];
    if (options.players) {
      const names = labels.filter((label) => label.side === side);
      for (const [index, label] of names.entries()) {
        const scale = (LABEL.name.size / 60) * unit,
          y = LABEL.name.y - (names.length - 1 - index) * LABEL.name.step;
        renderer.image(label.key, [cx, cy + y * unit], [label.size[0] * scale, label.size[1] * scale]);
      }
    }
    if (options.stats) {
      const lines = labelLines(state, side);
      for (const name of ["troops", "funds", "casualties"]) {
        const line = LABEL[name];
        renderer.text(`${side}${name}`, lines[name], at(line.y), color, "center", line.size, 1.5, {
          world: true,
          icon: line.icon,
          iconSize: line.iconSize,
        });
      }
    }
  }
}

// The hill's time: how far above the hill, and its size, in 1920 by 1080 HUD pixels.
const HILL_TIME = { y: 48, size: 32 };
/** Each side's points in King of the Mountain: a frame of holding a hill is one point. */
export function hillPoints(hill, frame) {
  return hill.before.map((points, side) => points + hill.holders.filter((holder) => holder === side).length * (frame - hill.since));
}
/** How long the hill's holder has held it, above the hill. Kept in step with
 * hill_time in engine/replay-sim/src/frame_draws.rs, which draws videos. */
export function drawHill(renderer, state, mapSize) {
  const hill = state.core.hill;
  if (!hill?.target) return;
  const [mw, mh] = mapSize,
    points = hillPoints(hill, state.core.frame),
    clock = (frames) => `${Math.floor(frames / 1800)}:${String(Math.floor(frames / 30) % 60).padStart(2, "0")}`;
  for (const [index, city] of hill.cities.entries()) {
    const holder = hill.holders[index],
      at = state.core.city_positions?.[city];
    if (!at || !rgb[holder]) continue;
    renderer.text(
      `hill${city}`,
      `${clock(Math.min(points[holder], hill.target))} / ${clock(hill.target)}`,
      [at[0] / mw, 1 - (at[1] - (HILL_TIME.y * mw) / 1920) / mh],
      rgb[holder],
      "center",
      HILL_TIME.size,
      1.5,
      { world: true },
    );
  }
}

/** The stat graphs of the last minutes (stats-graph.js), or the game's old corner
 * counters when the renderer draws no HUD shapes. */
export function drawStats(renderer, state, history = null, teams = null) {
  if (history && renderer.hudLine) return drawStatGraphs(renderer, state, history, teams);
  const economy = state.core.economy?.fields || {},
    sides = state.core.strength?.length || 2,
    gray = [200, 200, 200];
  renderer.text(
    "tcasualties",
    "Casualties: ",
    [0.00313, 0.05 * (sides + 1)],
    gray,
  );
  renderer.text(
    "tstrength",
    "Troops:  ",
    [0.99688, 0.05 * (sides + 1)],
    gray,
    "right",
  );
  renderer.text("tmoney", "Funds:  ", [0.99688, 0.95], gray, "right");
  for (let side = sides - 1; side >= 0; side--) {
    const y = 0.05 * (sides - side),
      income = economy.zasdxz?.[side]?.[0] || 0,
      arrow = income > 0 ? "▲" : income < 0 ? "▼" : "►";
    const count = (value, includeZero = false) =>
      state.frame > 1 && (value || includeZero)
        ? `~${((value || 0) * 100).toLocaleString("en-US")} `
        : "0";
    renderer.text(
      `${side}casualties`,
      count(state.core.troop_casualties?.[side]),
      [0.00313, y],
      rgb[side],
    );
    renderer.text(
      `${side}strength`,
      count(state.core.strength?.[side], true),
      [0.99688, y],
      rgb[side],
      "right",
    );
    renderer.text(
      `${side}money`,
      `${arrow}${Math.round(economy.zrtyz?.[side] || 0)} `,
      [0.99688, 0.95 - 0.05 * (sides - side)],
      rgb[side],
      "right",
    );
  }
}
