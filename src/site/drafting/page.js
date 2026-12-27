import { onMapCodesChanged } from "../../shared/map-codes.js";
// The Drafting page. Free-for-all maps for ten are often played as five against five,
// with captains drafting the players. The page shows a 10-player map as the game draws
// it at the start of a match; clicking a player's land puts them on team 1 (blue), then
// team 2 (red), then neither, so captains can see where each team's fronts would be.
// Names are set in the list beside the map, or by clicking a name on the map. The wheel
// zooms the map as the replay player zooms it, and dragging moves it.
import "./drafting.css";
import { readLobby } from "./lobby.js";
import { canRecord } from "./stats.js";
import { ICONS } from "./icons.js";
import { journal } from "./results.js";

import { drawMiniDot, usesDots } from "../../shared/unit-art.js";
import { SIDE_HEX, SIDE_LABELS } from "../../shared/sides.js";
import { COLOURS, FFA_SIZES, emptyDraft, ffaMaps, forgetUpload, keepUpload, lastMap, loadDraft, mapLayout, readUpload, saveDraft, savedUploads } from "./model.js";
import { ingameView } from "./ingame.js";
import { tankImage, tankNames } from "./tanks.js";
import { zoomView } from "../../player/view.js";

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Team 1 is blue, team 2 red.
const TEAMS = [
  { name: "Team 1", label: "Blue", colour: "#3d6bff", fill: "rgba(30, 80, 255, 0.42)", hover: "rgba(30, 80, 255, 0.24)" },
  { name: "Team 2", label: "Red", colour: "#ff3d3d", fill: "rgba(255, 20, 20, 0.42)", hover: "rgba(255, 20, 20, 0.24)" },
];
let element = null;
let state = null;

export function mount(target, showReplays) {
  element = target;
  const unsubscribe = onMapCodesChanged(() => {
    const selected = element.querySelector(".dr-map-button b");
    if (selected && state.entry) selected.textContent = state.entry.label;
    for (const item of element.querySelectorAll("[data-pick]")) {
      item.querySelector(".dr-map-title").textContent = picked(item.dataset.pick)[0]?.label ?? "";
    }
    state.results?.refreshLabels();
  });
  // `lists`: the maps of each free-for-all size, by size, once loaded; `tab`: the map
  // picker's tab, a size or "file".
  state = { unsubscribe, started: false, lists: {}, uploads: [], tab: 10, uploadError: null, uploading: false, entry: null, entryTab: 10, view: null, error: null, draft: emptyDraft(), opposingOnly: true, hover: null, picking: false, editing: null, labels: [], zoom: { zoom: 1, x: 0, y: 0 }, drag: null, dragged: false };
  element.addEventListener("click", onClick);
  {
    const current = state;
    state.stats = document.getElementById("draft-stats");
    state.stats.addEventListener("click",onClick);
    state.stats.addEventListener("input",onStatsInput);
    state.results = journal(games => {
      if (state !== current) return;
      state.stats.innerHTML = state.results.stats();
      void showReplays(games);
    });
    void state.results.refresh();
    addEventListener("focus", state.results.refresh);
  }
  element.addEventListener("input", onInput);
  element.addEventListener("pointermove", onPointer);
  element.addEventListener("pointerleave", onLeave, true);
  element.addEventListener("keydown", onKey);
  element.addEventListener("focusout", onFocusOut);
  element.addEventListener("wheel", onWheel, { passive: false });
  element.addEventListener("pointerdown", onDown);
  element.addEventListener("pointerup", onUp);
  element.addEventListener("change", onFiles);
  element.addEventListener("dragover", onDragOver);
  element.addEventListener("drop", onDrop);
  addEventListener("resize", draw);
  addEventListener("keydown", onEscape);
  render();
  void start();
}
export function unmount() {
  state?.unsubscribe();
  state?.results?.close();
  state?.results?.dispose();
  state?.stats?.removeEventListener("click",onClick);
  state?.stats?.removeEventListener("input",onStatsInput);
  if (state?.results) removeEventListener("focus", state.results.refresh);
  removeEventListener("resize", draw);
  removeEventListener("keydown", onEscape);
  element?.removeEventListener("click", onClick);
  element?.removeEventListener("input", onInput);
  element?.removeEventListener("pointermove", onPointer);
  element?.removeEventListener("pointerleave", onLeave, true);
  element?.removeEventListener("keydown", onKey);
  element?.removeEventListener("focusout", onFocusOut);
  element?.removeEventListener("wheel", onWheel);
  element?.removeEventListener("pointerdown", onDown);
  element?.removeEventListener("pointerup", onUp);
  element?.removeEventListener("change", onFiles);
  element?.removeEventListener("dragover", onDragOver);
  element?.removeEventListener("drop", onDrop);
  element = null;
  state = null;
}

/// The maps of a free-for-all size, loaded the first time its tab is shown.
async function loadList(size) {
  if (state.lists[size]) return state.lists[size];
  let list;
  try {
    list = await ffaMaps(size);
  } catch {
    list = [];
  }
  if (state) state.lists[size] = list;
  return list;
}

/// Opens the map shown last, or else the newest 10-player map.
async function start() {
  state.uploads = await savedUploads();
  const last = lastMap();
  if (!state) return;
  let chosen = null,
    tab = 10;
  if (last.tab === "file") (chosen = state.uploads.find((m) => m.key === last.key)), (tab = "file");
  else if (FFA_SIZES.includes(last.tab)) (chosen = (await loadList(last.tab)).find((m) => m.key === last.key)), (tab = last.tab);
  if (!state) return;
  if (!chosen) (chosen = (await loadList(10))[0]), (tab = 10);
  if (!state) return;
  state.started = true;
  state.tab = tab;
  if (chosen) await choose(chosen, tab);
  else render();
}

async function choose(entry, tab = state.tab) {
  state.results?.close();
  state.importing = null;
  state.importNote = "";
  Object.assign(state, { entry, entryTab: tab, view: null, error: null, draft: loadDraft(entry.key), picking: false, editing: null, hover: null, zoom: { zoom: 1, x: 0, y: 0 } });
  saveDraft(entry.key, state.draft, tab);
  render();
  try {
    const view = await ingameView(entry);
    if (state?.entry !== entry) return;
    state.view = view;
  } catch (error) {
    if (state?.entry !== entry) return;
    state.error = error.message || "The map could not be drawn.";
  }
  render();
}

function update(draft) {
  state.draft = draft;
  if (state.entry) saveDraft(state.entry.key, draft, state.entryTab);
  render();
}

const nameOf = (colour) => state.draft.names[colour]?.trim() || SIDE_LABELS[colour];
const playing = () => [...Array(COLOURS).keys()].filter((c) => !state.view || state.view.units[c] > 0);
const chip = (colour) => `<span class="dr-chip" style="--side:${SIDE_HEX[colour]}"><i></i>${escape(nameOf(colour))}</span>`;
/// Blue, then red, then no team.
const nextTeam = (team) => (team === null ? 0 : team === 0 ? 1 : null);

// Rendering. The whole page is drawn again on each change; a field being typed in
// keeps its focus and caret.
let rendering = false;
function render() {
  if (!element) return;
  const focused = document.activeElement?.closest?.("[data-name]") ? document.activeElement : null;
  const caret = focused ? [focused.dataset.name, focused.selectionStart, focused.selectionEnd, focused.hasAttribute("data-inline")] : null;
  rendering = true;
  element.innerHTML = page();
  rendering = false;
  draw();
  if (caret) {
    const field = element.querySelector(`[data-name="${caret[0]}"]${caret[3] ? "[data-inline]" : ":not([data-inline])"}`);
    field?.focus();
    field?.setSelectionRange(caret[1], caret[2]);
  }
}

function page() {
  const { entry, started } = state;
  const toolbar = `<div class="dr-toolbar">
      <button type="button" class="dr-map-button" data-act="pick-map"${started ? "" : " disabled"}>
        ${entry?.picture ? `<img src="${escape(entry.picture)}" alt="">` : `<span class="dr-map-blank">${ICONS.map}</span>`}
        <span><small>Map</small><b>${escape(entry?.label ?? (started ? "Choose a map" : "Loading maps"))}</b></span>
      </button>
      ${state.results ? `<button type="button" class="btn btn-primary" data-result="record"${state.view && canRecord(state.draft, playing()) ? "" : ' disabled'}>Record result</button>` : ""}
      <button type="button" class="dr-borders" role="switch" aria-checked="${state.opposingOnly}" data-act="opposing-borders"
        title="Hide borders between teammates and around unassigned players"${state.view ? "" : " disabled"}>
        Only show borders between opposing teams
      </button>
    </div>`;
  let body;
  if (!started) body = '<p class="empty">Loading the maps of shared replays.</p>';
  else if (!entry) body = '<p class="empty">Choose a map from shared replays, or upload a replay or map file.</p>';
  else body = board();
  return `<div class="dr-page"><h1 class="dr-title">Drafting</h1>${toolbar}${body}${state.picking ? mapDialog() : ""}</div>`;
}

function board() {
  const editing = state.editing;
  const map = state.view
    ? `<canvas data-map aria-label="The map as the game shows it"></canvas>
       <button type="button" class="dr-zoom-reset" data-act="zoom-reset" hidden>Reset zoom</button>
       ${editing !== null ? `<input type="text" class="dr-label-edit" data-name="${editing}" data-inline value="${escape(state.draft.names[editing])}" placeholder="${SIDE_LABELS[editing]}" maxlength="24" aria-label="${SIDE_LABELS[editing]} player" spellcheck="false" autocomplete="off" style="--side:${SIDE_HEX[editing]}">` : ""}
`
    : `<p class="empty">${escape(state.error ?? "Drawing the map as the game shows it.")}</p>`;
  const outlined = usesDots(state.view?.units.length);
  return `<div class="dr-board${outlined ? " outlined" : ""}"><aside class="dr-side">${roster()}${teamsPanel()}</aside><div class="dr-map">${map}</div></div>`;
}

// The ten colours: their names, and each one's team, which a click on its tag changes.
function roster() {
  const sides = state.draft.sides;
  return `<section class="dr-panel" aria-label="Players">
    <header><h2>Players</h2></header>
    <div class="dr-import">
      <button type="button" class="dr-link" data-act="screenshot"${!state.view || state.importing ? " disabled" : ""}>Import screenshot</button> or paste an image
      <input type="file" hidden data-lobby accept="image/*">
      <div role="status">${escape(state.importNote || "Full lobby or cropped player list")}</div>
    </div>
    <ol class="dr-players">${playing().map((colour) => {
      const t = sides[colour];
      return `<li style="--side:${SIDE_HEX[colour]}${t === null ? "" : `;--team:${TEAMS[t].colour}`}"${t === null ? "" : ` class="on-team"`}>
        <span class="dr-dot" title="${SIDE_LABELS[colour]}"></span>
        <span class="dr-player">
          <input type="text" data-name="${colour}" value="${escape(state.draft.names[colour])}" placeholder="${SIDE_LABELS[colour]}" maxlength="24" aria-label="${SIDE_LABELS[colour]} player" spellcheck="false" autocomplete="off">
          ${state.view ? `<span class="dr-stats">${statsText(state.view.cities[colour], state.view.troops[colour])}</span>` : ""}
        </span>
        <button type="button" class="dr-team-tag" data-cycle="${colour}" title="Change ${escape(nameOf(colour))}'s team">${t === null ? "None" : TEAMS[t].label}</button>
      </li>`;
    }).join("")}</ol></section>`;
}

const count = (value) => value.toLocaleString("en-US");
/// "6 cities · 2,400 troops": what a player or team starts with.
const statsText = (cities, troops) => `${count(cities)} ${cities === 1 ? "city" : "cities"} · ${count(troops)} troops`;

/// The two teams as they stand, under the players: who is on each, and what they
/// start with together.
function teamsPanel() {
  const sides = state.draft.sides;
  const any = sides.some((t) => t !== null);
  const view = state.view;
  const members = [0, 1].map((t) => playing().filter((c) => sides[c] === t));
  const total = (t, list) => members[t].reduce((sum, c) => sum + (list?.[c] ?? 0), 0);
  return `<section class="dr-panel" aria-label="Teams">
    <header><h2>Teams</h2><button type="button" class="dr-link" data-act="clear"${any ? "" : " disabled"}>Clear</button></header>
    ${[0, 1].map((t) => `<div class="dr-team" style="--team:${TEAMS[t].colour}">
        <div class="dr-team-head"><span class="dr-team-mark"></span><b>${TEAMS[t].name}</b><span class="dr-faint">${members[t].length} of ${Math.ceil(playing().length / 2)}</span></div>
        ${members[t].length
          ? `${view ? `<p class="dr-team-stats">${statsText(total(t, view.cities), total(t, view.troops))}</p>` : ""}<div class="dr-team-members">${members[t].map(chip).join("")}</div>`
          : '<p class="dr-faint dr-team-empty">No players yet</p>'}
      </div>`).join("")}
  </section>`;
}

// The map picker, as the map editor of More of Dots adds maps: a tab for the maps of
// shared free-for-alls of each size, with a card for each map, and a tab for files.
function mapDialog() {
  const tab = state.tab;
  const tabs = [...FFA_SIZES.map((size) => [size, `${size}P FFA`]), ["file", "From file"]];
  let body;
  if (tab === "file") {
    body = `<div class="dr-drop" data-drop>
        <strong>Drop a replay or map file here</strong>
        <small>A replay (.rep) gives the map it was played on; a map file (.txt) from the game's map_editor folder is used as it is.</small>
        <button type="button" class="btn btn-primary" data-act="upload"${state.uploading ? " disabled" : ""}>${state.uploading ? "Reading the file" : "Choose files"}</button>
        <input class="dr-file" type="file" accept=".rep,.json,.txt" multiple hidden>
      </div>
      ${state.uploadError ? `<p class="dr-error" role="alert">${escape(state.uploadError)}</p>` : ""}
      ${state.uploads.length ? `<h3 class="dr-cards-head">Your uploads</h3><ul class="dr-map-cards">${state.uploads.map((m, i) => card(m, `file:${i}`, true)).join("")}</ul>` : ""}`;
  } else {
    const list = state.lists[tab];
    body = !list
      ? '<p class="dr-faint dr-cards-note">Loading the maps.</p>'
      : list.length
        ? `<ul class="dr-map-cards">${list.map((m, i) => card(m, `${tab}:${i}`)).join("")}</ul>`
        : `<p class="dr-faint dr-cards-note">No ${tab}-player replays have been shared yet. Upload one from the From file tab.</p>`;
  }
  return `<div class="dr-dialog-back" data-act="close-maps"><div class="dr-dialog" role="dialog" aria-modal="true" aria-label="Choose a map">
    <header><h2>Choose a map</h2><button type="button" class="dr-icon" data-act="close-maps" aria-label="Close">${ICONS.close}</button></header>
    <div class="dr-tabs" role="tablist" aria-label="Map source">${tabs.map(([key, text]) =>
      `<button type="button" role="tab" data-tab="${key}" aria-selected="${tab === key}">${text}</button>`).join("")}</div>
    <div class="dr-tab-body" role="tabpanel">${body}</div></div></div>`;
}
/// A map's card: its picture with every unit, its name and the players of its newest replay.
function card(m, id, upload = false) {
  return `<li><button type="button" class="dr-map-card${m.key === state.entry?.key ? " is-current" : ""}" data-pick="${id}">
      <span class="dr-thumb"><canvas data-thumb="${id}" width="320" height="180"></canvas>${m.count ? `<span class="dr-badge right">${m.count} ${m.count === 1 ? "replay" : "replays"}</span>` : ""}</span>
      <span class="dr-map-title">${escape(m.label)}</span>
      <span class="dr-faint">${m.players.length ? escape(m.players.join(", ")) : upload ? "Uploaded map" : "No shared replays yet"}</span>
    </button>${upload ? `<button type="button" class="dr-forget" data-act="forget" data-key="${escape(m.key)}" aria-label="Remove ${escape(m.label)}" title="Remove">${ICONS.close}</button>` : ""}</li>`;
}
/// The map a card's id names: "<size>:<index>" or "file:<index>".
function picked(id) {
  const [tab, index] = id.split(":");
  const list = tab === "file" ? state.uploads : state.lists[Number(tab)];
  return [list?.[Number(index)] ?? null, tab === "file" ? "file" : Number(tab)];
}

// Drawing.
function draw() {
  if (!element || !state) return;
  const canvas = element.querySelector("canvas[data-map]");
  if (canvas) drawMap(canvas);
  for (const thumb of element.querySelectorAll("canvas[data-thumb]")) void drawThumb(thumb);
}

/// Where a point of the map is on the canvas, in its pixels, with the zoom.
function toCanvas(canvas, [x, y]) {
  const [mw, mh] = state.view.mapSize,
    { zoom, x: ox, y: oy } = state.zoom;
  return [ox * canvas.width + (x / mw) * canvas.width * zoom, oy * canvas.height + (y / mh) * canvas.height * zoom];
}
/// The point of the map at a point of the canvas, in the page's pixels.
function toMap(canvas, px, py) {
  const [mw, mh] = state.view.mapSize,
    { zoom, x, y } = state.zoom;
  return [((px / canvas.clientWidth - x) * mw) / zoom, ((py / canvas.clientHeight - y) * mh) / zoom];
}

/// The game's drawing with each team's land shaded, and the players' names where they start.
function drawMap(canvas) {
  const view = state.view;
  if (!view) return;
  const [mw, mh] = view.mapSize,
    dpr = devicePixelRatio || 1,
    width = canvas.clientWidth || 800;
  canvas.style.height = `${(width * mh) / mw}px`;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(((width * mh) / mw) * dpr);
  const fills = [];
  [0, 1].forEach((t) => {
    const polygons = view.contours.flatMap((list, side) => (state.draft.sides[side] === t ? list : []));
    if (polygons.length) fills.push({ polygons, color: TEAMS[t].fill });
  });
  // The land under the pointer shows what a click would do: the next team's colour,
  // or darker where the click takes the player off their team.
  if (state.hover !== null && view.contours[state.hover]) {
    const next = nextTeam(state.draft.sides[state.hover]);
    fills.push({ polygons: view.contours[state.hover], color: next === null ? "rgba(0, 0, 0, 0.28)" : TEAMS[next].hover });
  }
  const ctx = canvas.getContext("2d");
  ctx.drawImage(view.draw(canvas.width, fills, state.zoom, state.opposingOnly ? state.draft.sides : null), 0, 0);
  const reset = canvas.parentElement.querySelector(".dr-zoom-reset");
  if (reset) reset.hidden = state.zoom.zoom <= 1;

  drawNames(ctx, canvas, dpr);
}

// Names written as the game writes its labels: bold narrow text in the player's colour
// with a dark outline, above their capital. Their size follows the map's: NAME_SIZE
// pixels when the map is drawn at its widest (MAX_MAP_WIDTH, the page's width less the
// sidebar, drafting.css), smaller in a smaller window. Zooming in makes them up to
// twice as large again. They can be clicked to rename the player.
const NAME_SIZE = 24;
const MAX_MAP_WIDTH = 1560 - 2 * 24 - 260 - 16;
const MAX_ZOOM = 6;
function drawNames(ctx, canvas, dpr) {
  const view = state.view,
    size = NAME_SIZE * (canvas.clientWidth / MAX_MAP_WIDTH) * (1 + (state.zoom.zoom - 1) / (MAX_ZOOM - 1)) * dpr;
  state.labels = [];
  const field = canvas.parentElement.querySelector(".dr-label-edit");
  const editing = field ? Number(field.dataset.name) : null;
  const inside = (x, y, w, h) => [
    Math.min(canvas.width - w / 2 - 2 * dpr, Math.max(w / 2 + 2 * dpr, x)),
    Math.min(canvas.height - h / 2 - 2 * dpr, Math.max(h / 2 + 2 * dpr, y)),
  ];
  ctx.save();
  ctx.font = `bold ${size}px "Arial Narrow", Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = size / 4;
  ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
  for (const side of playing()) {
    const at = view.centres[side];
    if (!at) continue;
    const [cx, cy] = toCanvas(canvas, at),
      name = nameOf(side),
      w = ctx.measureText(name).width + size / 2,
      h = size * 1.35,
      [x, y] = inside(cx, cy - size * 1.5, w, h);
    if (side === editing) {
      field.style.left = `${x / dpr}px`;
      field.style.top = `${y / dpr}px`;
      continue;
    }
    state.labels.push({ side, x: (x - w / 2) / dpr, y: (y - h / 2) / dpr, width: w / dpr, height: h / dpr });
    ctx.strokeText(name, x, y);
    ctx.fillStyle = SIDE_HEX[side];
    ctx.fillText(name, x, y);
  }
  ctx.restore();
}

async function drawThumb(canvas) {
  const [entry] = picked(canvas.dataset.thumb);
  if (!entry) return;
  try {
    const layout = await mapLayout(entry);
    const tanks = await Promise.all(layout.tanks.map((points, side) => points.length ? tankImage(tankNames[side]) : null));
    if (!canvas.isConnected) return;
    const ctx = canvas.getContext("2d");
    const scale = canvas.width / layout.world[0], outlined = usesDots(layout.sides);
    ctx.drawImage(layout.picture, 0, 0, canvas.width, canvas.height);
    for (let side = 0; side < COLOURS; side++) {
      ctx.fillStyle = SIDE_HEX[side];
      for (const [x, y] of layout.infantry[side]) {
        if (outlined) drawMiniDot(ctx, side, x * scale, y * scale, false);
        else ctx.fillRect(x * scale - 1.5, y * scale - 1.5, 3, 3);
      }
      for (const [x, y] of layout.tanks[side]) ctx.drawImage(tanks[side], x * scale - 3.5, y * scale - 3.5, 7, 7);
    }
  } catch {
    canvas.closest(".dr-thumb")?.setAttribute("data-failed", "");
  }
}

/// What is under the pointer on the map: a player's name, or their land.
function under(canvas, event) {
  const rect = canvas.getBoundingClientRect(),
    px = event.clientX - rect.left,
    py = event.clientY - rect.top;
  const label = state.labels.find((l) => px >= l.x && px <= l.x + l.width && py >= l.y && py <= l.y + l.height);
  if (label) return { side: label.side, name: true };
  const side = state.view.sideAt(toMap(canvas, px, py));
  return { side: side !== null && playing().includes(side) ? side : null, name: false };
}

/// The land under the pointer is outlined.
function hover(side) {
  if (state.hover === side) return;
  state.hover = side;
  const canvas = element.querySelector("canvas[data-map]");
  if (canvas) drawMap(canvas);
}

// Events.
function onPointer(event) {
  if (state.drag) return pan(event);
  if (event.target.closest?.(".dr-label-edit")) return;
  const canvas = event.target.closest?.("canvas[data-map]");
  if (!canvas || !state.view) return hover(null);
  const { side, name } = under(canvas, event);
  canvas.style.cursor = name ? "text" : side !== null ? "pointer" : "default";
  hover(side);
}
// The wheel zooms in and out at the pointer; dragging moves a zoomed map. A drag is not a click.
function onWheel(event) {
  const canvas = event.target.closest?.("canvas[data-map]");
  if (!canvas || !state.view) return;
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const steps = event.deltaY / (event.deltaMode === 1 ? 3 : 100);
  state.zoom = zoomView(state.zoom, [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height], Math.pow(1.2, -steps));
  drawMap(canvas);
}
function onDown(event) {
  const canvas = event.target.closest?.("canvas[data-map]");
  if (!canvas || event.button !== 0) return;
  state.drag = { canvas, x: event.clientX, y: event.clientY, from: state.zoom, moved: false };
  canvas.setPointerCapture(event.pointerId);
}
function pan(event) {
  const { canvas, x, y, from } = state.drag;
  const dx = event.clientX - x,
    dy = event.clientY - y;
  if (!state.drag.moved && Math.hypot(dx, dy) < 5) return;
  state.drag.moved = true;
  canvas.style.cursor = "grabbing";
  const zoom = from.zoom,
    clamp = (value) => Math.max(1 - zoom, Math.min(0, value));
  state.zoom = { zoom, x: clamp(from.x + dx / canvas.clientWidth), y: clamp(from.y + dy / canvas.clientHeight) };
  drawMap(canvas);
}
function onUp() {
  if (!state.drag) return;
  state.dragged = state.drag.moved;
  if (state.drag.moved) state.drag.canvas.style.cursor = "";
  state.drag = null;
}

function onLeave(event) {
  if (event.target === element || event.target.classList?.contains("dr-map")) {
    hover(null);
  }
}

function onStatsInput(event) {
  state.results.input(event);
}
function onClick(event) {
  const target = event.target;
  const result = target.closest("[data-result], .rs-board [data-page]");
  if (result) return state.results.click(result, state.entry, state.draft, playing());
  if (state.dragged) {
    state.dragged = false;
    if (target.closest("canvas[data-map]")) return;
  }
  const act = target.closest("[data-act]");
  if (act?.dataset.act === "screenshot") return element.querySelector("[data-lobby]").click();
  if (act?.dataset.act === "close-maps" && (target === act || act.tagName === "BUTTON")) {
    state.picking = false;
    return render();
  }
  const tabButton = target.closest("[data-tab]");
  if (tabButton) {
    const tab = tabButton.dataset.tab === "file" ? "file" : Number(tabButton.dataset.tab);
    state.tab = tab;
    state.uploadError = null;
    render();
    if (tab !== "file" && !state.lists[tab]) void loadList(tab).then(() => state?.picking && state.tab === tab && render());
    return;
  }
  const pick = target.closest("[data-pick]");
  if (pick) {
    const [entry, tab] = picked(pick.dataset.pick);
    return entry ? void choose(entry, tab) : undefined;
  }
  if (target.closest(".dr-dialog") && !act) return;
  if (act) {
    const what = act.dataset.act;
    if (what === "pick-map") {
      state.picking = true;
      state.tab = state.entry ? state.entryTab : state.tab;
      state.uploadError = null;
      render();
      element.querySelector(".dr-dialog .dr-icon")?.focus();
      if (state.tab !== "file" && !state.lists[state.tab]) {
        const tab = state.tab;
        void loadList(tab).then(() => state?.picking && state.tab === tab && render());
      }
      return;
    }
    if (what === "opposing-borders") {
      state.opposingOnly = !state.opposingOnly;
      act.setAttribute("aria-checked", String(state.opposingOnly));
      return draw();
    }
    if (what === "zoom-reset") {
      state.zoom = { zoom: 1, x: 0, y: 0 };
      return draw();
    }
    if (what === "clear") return update({ ...state.draft, sides: new Array(COLOURS).fill(null) });
    if (what === "upload") return element.querySelector(".dr-file")?.click();
    if (what === "forget") {
      const key = act.dataset.key;
      state.uploads = state.uploads.filter((m) => m.key !== key);
      void forgetUpload(key);
      return render();
    }
  }
  const cycle = target.closest("[data-cycle]");
  if (cycle) return setTeam(Number(cycle.dataset.cycle));
  // A click that closed a name being typed lands on the map drawn before; it only closes the field.
  const canvas = target.closest("canvas[data-map]");
  if (canvas?.isConnected && state.view) {
    const { side, name } = under(canvas, event);
    if (side === null) return;
    if (!name) return setTeam(side);
    state.editing = side;
    render();
    element.querySelector(".dr-label-edit")?.select();
  }
}
// Files chosen or dropped on the From file tab: each becomes an uploaded map, and the
// first is opened. Files dropped here are not added to the visitor's replays.
async function upload(files) {
  if (!files.length || state.uploading) return;
  state.uploading = true;
  state.uploadError = null;
  render();
  const failed = [];
  let first = null;
  for (const file of files) {
    try {
      const entry = await readUpload(file);
      state.uploads = [entry, ...state.uploads.filter((m) => m.key !== entry.key)];
      await keepUpload(entry);
      first ??= entry;
    } catch (error) {
      failed.push(error.message);
    }
  }
  if (!state) return;
  state.uploading = false;
  state.uploadError = failed.length ? failed.join(" ") : null;
  if (first && !failed.length) return void choose(first, "file");
  render();
}
export function pasteLobby(images) {
  if (!state?.view || state.picking || document.querySelector("dialog[open]")) return;
  void importNames(images[0], images.slice(1));
}

async function importNames(file, alternatives = []) {
  if (!file || !state.view || state.importing) return;
  const request = state.importing = {};
  const before = state.draft.names;
  state.importNote = "Reading names on this device…";
  render();
  try {
    let rows;
    for (const candidate of [file, ...alternatives]) {
      try { rows = await readLobby(candidate); }
      catch { continue; }
      if (rows.length) break;
    }
    if (!rows) throw Error();
    if (state?.importing !== request) return;
    const names = [...state.draft.names];
    const active = playing();
    let count = 0;
    for (const [side, name] of rows) {
      if (!active.includes(side) || names[side] !== before[side]) continue;
      names[side] = name;
      count++;
    }
    state.importing = null;
    state.importNote = count ? `Filled ${count} of ${active.length}. Check the names below.` : "No matches. Try a clearer crop with dots and names.";
    if (count) return update({ ...state.draft, names });
  } catch {
    if (state?.importing !== request) return;
    state.importing = null;
    state.importNote = "Could not read this image. Try a PNG screenshot.";
  }
  render();
}

function onFiles(event) {
  if (event.target.matches("[data-lobby]")) return void importNames(event.target.files[0]);
  if (!event.target.classList?.contains("dr-file")) return;
  const files = [...event.target.files];
  event.target.value = "";
  void upload(files);
}
function onDragOver(event) {
  if (event.target.closest?.("[data-drop]")) event.preventDefault();
}
function onDrop(event) {
  if (!event.target.closest?.("[data-drop]")) return;
  // Taken here: the site's own drop handler (main.js) leaves files it sees taken.
  event.preventDefault();
  void upload([...(event.dataTransfer?.files ?? [])].filter((file) => /\.(rep|json|txt)$/i.test(file.name)));
}

function setTeam(side) {
  const sides = [...state.draft.sides];
  sides[side] = nextTeam(sides[side]);
  update({ ...state.draft, sides });
}

function onInput(event) {
  const field = event.target.closest("[data-name]");
  if (!field) return;
  const names = [...state.draft.names];
  names[Number(field.dataset.name)] = field.value;
  update({ ...state.draft, names });
}

// A name typed on the map is kept as it is typed; Enter, Escape or clicking away closes the field.
function finishEditing() {
  if (state.editing === null) return;
  state.editing = null;
  render();
}
function onKey(event) {
  if (!event.target.closest?.(".dr-label-edit") || (event.key !== "Enter" && event.key !== "Escape")) return;
  event.preventDefault();
  event.stopPropagation();
  finishEditing();
}
function onFocusOut(event) {
  if (!rendering && event.target.closest?.(".dr-label-edit")) finishEditing();
}
// Escape closes the map picker.
function onEscape(event) {
  if (event.key === "Escape" && state?.picking) {
    state.picking = false;
    render();
  }
}
