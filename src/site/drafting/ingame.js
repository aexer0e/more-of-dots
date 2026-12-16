// A map as the game shows it when a match starts: its terrain, cities, flags,
// capitals, every unit and the front lines, drawn by the Play page's own renderer
// (src/play/game.js) from the engine's first frame. The Drafting page shades each
// team's land between the terrain and everything drawn on it.
import { territoryCentres } from "./stats.js";
import { Game } from "../../play/game.js";
import { mapBytes } from "./model.js";
import { draftImage, tankImage, tankNames } from "./tanks.js";

const base = new URL(import.meta.env.BASE_URL, document.baseURI).href;

/** A match that is opened, drawn at its first frame, and never played. */
class Still extends Game {
  constructor(replay) {
    super({ canvas: document.createElement("canvas"), base, replay, frame: 0, side: null, room: null, names: null });
    // As a spectator sees the start: no orders, bars, stats or names, only the flags.
    this.options = { orders: false, health: false, morale: false, flags: true, stats: false, icons: false, players: false };
    this.width = 1600;
    this.shade = [];
    const renderer = this.renderer,
      drawWorld = renderer.drawWorld.bind(renderer),
      drawLocal = renderer.drawLocal.bind(renderer);
    // The shading goes in right after the terrain, under the lines, cities and units.
    renderer.drawWorld = (ctx, draw, view) => {
      if (draw.type === "shade") return fill(ctx, draw.fills);
      drawWorld(ctx, draw.type === "image" ? draftImage(draw) : draw, view);
    };
    renderer.drawLocal = () => {
      const at = renderer.draws.findIndex((draw) => draw.type === "image" && draw.name === "map");
      if (this.shade.length) renderer.draws.splice(at + 1, 0, { type: "shade", fills: this.shade });
      drawLocal();
    };
  }
  layout() {
    const [mw, mh] = this.mapSize,
      width = this.width,
      height = Math.round((width * mh) / mw);
    if (this.canvas.width !== width || this.canvas.height !== height) (this.canvas.width = width), (this.canvas.height = height);
    this.renderer.frame = { ox: 0, oy: 0, vw: width, vh: height, dpr: 1 };
  }
  // No controls, sounds, waiting messages or repaints of its own.
  attach() {}
  hud() {}
  loop() {}
  /** Runs one tick with no orders: the territory and its front lines come with the first. */
  step() {
    return new Promise((resolve) => {
      this.firstFrame = resolve;
      this.request([null]);
    });
  }
}

function fill(ctx, fills) {
  for (const { polygons, color, stroke } of fills) {
    ctx.beginPath();
    for (const polygon of polygons) {
      polygon.forEach((point, index) => (index ? ctx.lineTo(point[0], point[1]) : ctx.moveTo(point[0], point[1])));
      ctx.closePath();
    }
    if (color) {
      ctx.fillStyle = color;
      ctx.fill("evenodd");
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(2, ctx.canvas.width ? 2.5 / ctx.getTransform().a : 2.5);
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  }
}

const views = new Map();
/**
 * The map of `entry` (model.js: ffaMaps, readUpload) as the game draws it:
 * `{ mapSize, contours, centres, units, cities, troops, draw(width, fills, zoom, borderTeams) → canvas, sideAt([x, y]) }`:
 * each side's territory, where its name goes, and how many units, cities and troops it has.
 */
export function ingameView(entry) {
  if (!views.has(entry.key)) {
    const loading = (async () => {
      const replay = await mapBytes(entry);
      const game = new Still(replay);
      const regions = await game.load({ startingRegions:true });
      clearInterval(game.clock);
      for (let tick = 0; tick < 30 && !game.state?.render?.contours?.length; tick++) await game.step();
      // Stopped at the start: no clock, no worker.
      game.destroy();
      // Play already loaded the first four colours. Only fetch missing tanks.
      const tanks = new Set(game.state.dots.filter((dot) => dot.type === "tank").map((dot) => tankNames[dot.color]));
      await Promise.all([...tanks].map(async (name) => {
        if (!game.renderer.sources.has(name)) game.renderer.texture(name, await tankImage(name));
      }));
      // Drawn on the page, as a map of the game's own size is drawn.
      game.reuse = undefined;
      game.paintCache = null;
      const contours = game.state?.render?.contours ?? [];
      const paths = contours.map((polygons) => {
        const path = new Path2D();
        for (const polygon of polygons) {
          polygon.forEach((p, i) => (i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1])));
          path.closePath();
        }
        return path;
      });
      const probe = document.createElement("canvas").getContext("2d");
      const sideAt = ([x, y]) => {
        const side = paths.findIndex((path) => probe.isPointInPath(path, x, y, "evenodd"));
        return side >= 0 ? side : null;
      };
      // Each side's units, and where its name goes: its capital, or the middle of its units.
      const units = contours.map(() => []);
      for (const dot of game.state?.dots ?? []) if (dot.health > 0 && units[dot.color]) units[dot.color].push(dot.position);
      const capitals = (game.state?.core?.capitals ?? []).map((city) => city.position).filter(Boolean);
      const centres = units.map((list, side) => {
        if (!list.length) return null;
        const capital = capitals.find((position) => sideAt(position) === side);
        return capital ?? [list.reduce((sum, p) => sum + p[0], 0) / list.length, list.reduce((sum, p) => sum + p[1], 0) / list.length];
      });
      // What each side starts with, as the game counts it: the cities it holds, and its
      // troops. Troops are the game's strength (each unit's health added up, as
      // engine/replay-sim/src/sim.rs counts it) in hundreds, as its Troops line shows them.
      // Units are counted at full health, as the match starts: the frame drawn here comes
      // after a few ticks, in which some lose a little.
      const cities = contours.map(() => 0);
      for (const city of game.state?.core?.cities ?? []) if (cities[city.color] !== undefined) cities[city.color]++;
      const troops = contours.map(() => 0);
      for (const dot of game.state?.dots ?? []) if (dot.health > 0 && troops[dot.color] !== undefined) troops[dot.color] += Math.trunc(dot.max_health ?? dot.health) * 100;
      return {
        mapSize: game.mapSize,
        contours,
        centres,
        areaCentres:territoryCentres(regions, contours.length),
        ownership: { width:regions.width, height:regions.height, grid:regions.grid },
        terrain: game.terrain,
        units: units.map((list) => list.length),
        cities,
        troops,
        /** Draws the map `width` pixels wide; `zoom` is the player's view (src/player/view.js). */
        draw(width, fills, zoom = { zoom: 1, x: 0, y: 0 }, borderTeams = null) {
          // Picks replace the assignment array. Hovering and zooming reuse the same lines.
          if (game.borderTeams !== borderTeams) {
            game.borderTeams = borderTeams;
            game.paintCache = null;
          }
          game.width = Math.max(1, Math.round(width));
          game.shade = fills;
          game.renderer.view = zoom;
          game.paint(performance.now());
          return game.canvas;
        },
        sideAt,
      };
    })();
    views.set(entry.key, loading);
    loading.catch(() => views.delete(entry.key));
  }
  return views.get(entry.key);
}
