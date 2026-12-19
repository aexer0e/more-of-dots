// A test match on the map being edited: the play page's battlefield and controls
// (src/play/game.js) on a canvas over the map, simulated by the WebAssembly
// engine from the map's first frame. Every team's units take orders; the selected
// team's economy is shown. Production, surrender, peace and chat are not part of a
// test match, and there is no fog of war.
import { battlefieldArt } from "../../shared/unit-art.js";
import { SIDE_LABELS } from "../../shared/sides.js";
import { Game } from "../../play/game.js";
import { readTerrain, unpackGroups } from "../../play/orders.js";
import { prepareMap } from "../../player/map.js";
import { drawTerritoryLabels } from "../../player/overlays.js";
import { nameCanvas } from "../../player/name-label.js";

const NAMES = SIDE_LABELS;

function image(src) {
  return new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error(`Cannot load ${src}`));
    element.src = src;
  });
}

/** Stands in for the match room: the orders given since the last turn become the
 * next turn, one command for each team whose units were ordered. */
class LocalRoom {
  constructor(game) {
    this.game = game;
    this.pending = new Map();
  }
  send(message) {
    if (message.type !== "command") return;
    for (const [id, points] of [...(message.orders || []), ...unpackGroups(message.groups)]) {
      this.pending.delete(id);
      this.pending.set(id, points);
    }
  }
  need(turn) {
    const teams = new Map((this.game.state?.dots || []).map((dot) => [dot.id, dot.color]));
    const bySide = new Map();
    for (const [id, points] of this.pending) {
      const side = teams.get(id) ?? this.game.side;
      if (!bySide.has(side)) bySide.set(side, []);
      bySide.get(side).push([id, points]);
    }
    const commands = [...bySide].map(([side, orders]) => ({ side, orders }));
    this.pending = new Map();
    this.game.addTurn({ turn, commands });
  }
  close() {}
}

export class TestMatch extends Game {
  constructor({ canvas, base, side, teams, onEnd }) {
    super({ canvas, base, replay: null, frame: 0, side, room: null, names: NAMES.slice(0, teams).map((name) => [name]), onEnd });
    this.room = new LocalRoom(this);
    this.sound = { start() {}, frame() {}, end() {}, stop() {} };
    this.active = true;
  }

  async run(replay) {
    this.worker = new Worker(new URL("./run-worker.js", import.meta.url), { type: "module" });
    const opened = new Promise((resolve, reject) => {
      this.worker.onmessage = ({ data }) => {
        if (data.kind === "opened") resolve(data);
        else if (data.kind === "error") reject(new Error(data.error));
      };
      this.worker.onerror = (event) => reject(new Error(event.message || "The game engine stopped."));
    });
    this.worker.postMessage({ kind: "open", replay, base: this.base });
    const { staticRecord, info, terrain } = await opened;
    this.worker.onmessage = ({ data }) => this.receive(data);
    this.staticRecord = staticRecord;
    this.info = info;
    this.terrain = terrain ? readTerrain(terrain) : null;
    this.tick = this.queuedTicks = this.startFrame = info.tick;
    this.mapSize = staticRecord.static_core.map_size;
    this.sides = staticRecord.player_labels?.length || 2;
    const surface = await createImageBitmap(await image(`data:image/png;base64,${staticRecord.rendered_map_surface || staticRecord.source_map_surface}`));
    this.renderer.texture("map", prepareMap(surface, this.mapSize, staticRecord.static_core.city_positions, !!staticRecord.rendered_map_surface));
    await Promise.all(battlefieldArt.map(async (name) => this.renderer.texture(name, await createImageBitmap(await image(`${this.base}player-assets/${name}.png`)))));
    // Three or more teams show each team's name and stats on its territory, as the game does.
    this.labels = [];
    if (this.sides > 2) {
      await Promise.all(["swords_icon", "coin_icon", "cross_icon"].map(async (name) => this.renderer.texture(name, await createImageBitmap(await image(`${this.base}player-assets/${name}.png`)))));
      for (let side = 0; side < this.sides; side++) {
        const key = `label-${side}`, picture = nameCanvas(NAMES[side], side);
        this.renderer.texture(key, await createImageBitmap(picture));
        this.labels.push({ key, size: [picture.width, picture.height], side, slot: 0 });
      }
    }
    await new Promise((resolve) => {
      this.firstFrame = resolve;
      this.request([]);
    });
    this.attach();
    let last = performance.now();
    this.clock = setInterval(() => {
      const now = performance.now();
      this.advance(Math.min(now - last, 1000));
      last = now;
    }, 10);
    const loop = (now) => {
      if (!this.active) return;
      if (this.state) this.paint(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    this.start(0);
  }

  /** No fog of war: every side is shown. */
  request(steps) {
    this.busy = true;
    this.worker.postMessage({ kind: "steps", steps, draw: true });
  }

  /** The team whose economy is shown. Units of every team can still be ordered. */
  setSide(side) {
    this.side = side;
  }

  /** Every team's units can be selected and ordered. */
  myUnits() {
    return (this.state?.dots || []).filter((dot) => dot.health > 0);
  }

  /** Orders reach the simulation for every team, not only the shown one. */
  applyTurn(commands) {
    for (const entry of commands) if (entry.orders) for (const [id] of entry.orders) this.inflight.delete(id);
    return super.applyTurn(commands);
  }

  /** Draws every team as your own (orders and health bars); the economy panel
   * stays on the shown team. */
  paint(now) {
    const side = this.side;
    this.side = null;
    this.hud = (time) => {
      this.side = side;
      Game.prototype.hud.call(this, time);
    };
    try {
      super.paint(now);
    } finally {
      this.side = side;
      delete this.hud;
    }
  }

  /** Two teams keep the corner stats and name column; more show theirs on their territory. */
  drawSides(r, state, options) {
    if (this.sides > 2) {
      if (options.stats || options.players) drawTerritoryLabels(r, state, this.mapSize, options, this.labels);
    } else super.drawSides(r, state, options);
  }

  canvasPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    return [((event.clientX - rect.left) * this.canvas.width) / rect.width, ((event.clientY - rect.top) * this.canvas.height) / rect.height];
  }

  sendProduction() {}
  surrender() {}
  offerPeace() {}
  productionClick(hud) {
    // The production widget shows, but its controls do nothing in a test match.
    return hud[1] >= 810 && (hud[0] <= 470 || hud[0] >= 1450);
  }

  attach() {
    // The game listens on the window; those listeners stop when the match ends.
    const own = globalThis.addEventListener;
    globalThis.addEventListener = (type, listener, options) =>
      own.call(globalThis, type, (event) => { if (this.active) listener(event); }, options);
    try {
      super.attach();
    } finally {
      globalThis.addEventListener = own;
    }
  }

  destroy() {
    this.active = false;
    super.destroy();
  }
}
