export { draftMode } from "./stats.js";
export { DRAW } from "../../shared/draft-replay.js";
import "./results.css";
import { replayNames, draftTroops, historySamples } from "../../shared/draft-replay.js";
import { mapGroup } from "../../shared/map-codes.js";
import { placeMapLabels } from "./stats.js";
import { terrainAt } from "../../play/orders.js";
import { regionAt } from "../../play/setup.js";
import { ICONS } from "./icons.js";
import { ffaMaps, savedUploads } from "./model.js";
import { draftFills } from "../../shared/battlefield.js";
import { ingameView } from "./ingame.js";
import { readHeader } from "../library.js";
import { mapIdentity, mapLabel, publishedMaps, identityPicture, queuedTroops } from "../sharing.js";

import { group, assumedMatch, endpoint } from "./preview.js";
import { fetchShared, thumbLink, listShared } from "../share.js";
// Preview-only, read-only overlay. Never POST imported or inferred games to
// the replay service or mix them into the local journal's recorded results.
let fixtures;
async function sharedGames() {
  const maps = await publishedMaps();
  const found = new Map();
  for (let offset = 0; ; ) {
    const page = await listShared({modes:"10P", sort:"newest", limit:48, offset});
    for (const r of page.replays) {
      if (r.mode !== "10P" || r.players.length !== 10 || !/^[a-f0-9]{16}$/.test(r.id)) continue;
      const map = mapIdentity(r.mapKey,maps);
      const game = assumedMatch(r,map,mapLabel(map,maps));
      game.picture = identityPicture(map,maps) || thumbLink(r.id);
      found.set(r.id,game);
    }
    offset += page.replays.length;
    if (!page.replays.length || offset >= page.total) break;
  }
  return [...found.values()];
}

export async function pastGames(local) {
  if (!local) {
    const response = await fetch(endpoint);
    if (!response.ok) throw Error("Match history unavailable.");
    local = await response.json();
  }
  // Use one grouping key for cards, statistics and the newly saved match.
  // Attachments still use the original match ID, never the map key.
  local = local.map(game => ({ ...game, map:mapGroup(game.map) }));
  if (group !== "samples") return local;
  // Retire the previous demo rows without deleting any saved games.
  const recorded = local.filter(g => !g.map.startsWith("example-") && !(g.id === 5 && g.label === "Sample 5v5"));
  fixtures ??= sharedGames().catch(error => { fixtures = null; throw error; });
  return recorded.concat(await fixtures).sort((a,b) => b.saved-a.saved);
}

export function address(id = "") {
  const url = new URL(location.href);
  url.searchParams.delete("match");
  if (group === "live") for (const param of ["sample","test"]) url.searchParams.delete(param);
  if (id) url.searchParams.set("match",id);
  return url.pathname + url.search;
}
const key = game => `${group}-${game.id}-${game.saved}`;
export function picture(game) {
  return game.picture || localStorage.getItem(key(game)) || "";
}

export function remember(game, src) {
  localStorage.setItem(key(game),src || "");
}
export function teamMap(game) {
  const teams = Array(10).fill(null);
  for (const p of game.players) teams[p.side] = p.team;
  return teams;
}

// These local previews keep original replay files in their own browser store.
// Attaching one never publishes it or adds it to the ordinary replay library.
let db;
async function stored(id, record) {
  db ??= new Promise((resolve,reject) => {
    const open = indexedDB.open("draft-attachments",1);
    open.onupgradeneeded = () => open.result.createObjectStore("files");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const connection = await db;
  const saved = await new Promise((resolve,reject) => {
    const tx = connection.transaction("files", record ? "readwrite" : "readonly");
    const files = tx.objectStore("files");
    const request = record ? files.put(record,id) : files.get(id);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
  return saved;
}

// One lossless, unshaded starting view per map, independent of match thumbnails.
const covers = new Map();
async function renderMap(game, file) {
  if (file?.remote) file = await attachment(game);
  const key = game.map;
  let entry;
  if (file) entry = {key, replay:new Uint8Array(await file.blob.arrayBuffer())};
  else if (key.startsWith("vanilla:")) entry = {key};
  else if (key.startsWith("upload:")) entry = (await savedUploads()).find(m => m.key === key);
  else entry = (await ffaMaps(game.players.length)).find(m => m.key === key);
  if (!entry) return null;
  const view = await ingameView(entry);
  const canvas = view.draw(view.mapSize[0], []);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  return blob && { src:URL.createObjectURL(blob), centres:view.areaCentres, size:view.mapSize, terrain:view.terrain, ownership:view.ownership };
}
const anchors = new WeakMap();
const labelLayout = new ResizeObserver(entries => {
  for (const { target, contentRect } of entries) {
    const { width, height } = contentRect;
    const { centres, size, terrain, ownership } = anchors.get(target);
    const surface = terrain && ((x,y) => {
      const point = [x*size[0]/width, y*size[1]/height];
      return terrainAt(terrain, point) === 1 ? -1 : regionAt(ownership, point);
    });
    const tags = Array.from(target.children, el => {
      const point = centres[el.dataset.side];
      const rect = el.getBoundingClientRect();
      return { el, side:Number(el.dataset.side), w:rect.width, h:rect.height,
        x:point ? width * point[0] / size[0] : width/2,
        y:point ? height * point[1] / size[1] : height/2 };
    });
    const placed = placeMapLabels(tags, width, height, surface);
    target.classList.toggle("positioned", placed.length === tags.length);
    for (const { tag:{el},left,top } of placed) {
      el.style.left = left+"px";
      el.style.top = top+"px";
    }
  }
});
export function resetMapLabels() { labelLayout.disconnect(); }

export async function showMap(img, game, file) {
  if (!covers.has(game.map)) covers.set(game.map, renderMap(game, file).catch(() => null));
  const pending = covers.get(game.map);
  const map = await pending;
  if (pending !== covers.get(game.map)) return;
  if (!map) covers.delete(game.map);
  if (!img.isConnected || !map) return;
  img.src = map.src;
  img.parentElement.style.aspectRatio = map.size.join(" / ");
  const labels = img.nextElementSibling;
  anchors.set(labels, map);
  labelLayout.observe(labels);
}
export function releaseMaps() {
  resetMapLabels();
  for (const pending of covers.values()) pending.then(map => { if (map) URL.revokeObjectURL(map.src); });
  covers.clear();
}

// Capture before the next game reuses this map's canvas. Cache the completed
// image by saved game, never by map alone.
export async function thumbnail(game, file, entry) {
  const id = "thumb-" + key(game);
  if (!entry) {
    const cached = await stored(id);
    if (cached) return cached;
    if (file?.remote) file = await attachment(game);
    if (!entry && file) entry = {key:game.map, replay:new Uint8Array(await file.blob.arrayBuffer())};
    if (!entry && game.map.startsWith("vanilla:")) entry = {key:game.map};
    if (!entry) return null;
  }
  const view = await ingameView(entry);
  const teams = teamMap(game);
  const fills = draftFills(view.contours, teams);
  const src = view.draw(720,fills,undefined,teams).toDataURL("image/webp",.88);
  await stored(id,src);
  return src;
}

export function summary(game) {
  return group === "live" ? Promise.resolve({remote:true,frames:game.frames}) : attachment(game);
}

const downloads = new Map();
async function download(game) {
  const response = await fetch(endpoint + "/" + game.id + ".rep");
  if (!response.ok) throw Error("Replay unavailable.");
  const file = new File([await response.blob()],game.id+".rep");
  const result = {blob:file, name:file.name, frames:game.frames};
  await stored(key(game),result).catch(() => {});
  return result;
}

export async function attachment(game, record) {
  const saved = await stored(key(game),record).catch(error => {
    if (group !== "live" || record) throw error;
  });
  if (!record && !saved && group === "live") {
    if (!downloads.has(game.id)) downloads.set(game.id,download(game).finally(() => downloads.delete(game.id)));
    return downloads.get(game.id);
  }
  if (record || saved || !game.sharedId) return saved;
  const blob = await fetchShared(game.sharedId);
  if (!blob) return null;
  const sample = {blob, name:game.sharedId+".rep", frames:game.frames};
  await stored(key(game),sample);
  return sample;
}

export async function prepare(game, file, entry) {
  const header = await readHeader(new Uint8Array(await file.arrayBuffer()));
  if (!(header.frames > 0) || !header.mapKey) throw Error("Choose a recorded game with a map.");
  const names = replayNames(header.players);
  if (!names) throw Error("Choose a replay with a distinct player name for each starting colour.");
  // An upload key identifies the local file, not the map inside it.
  const maps = await publishedMaps();
  const map = mapIdentity(header.mapKey, maps);
  const expected = entry?.upload ? mapIdentity((await readHeader(entry.replay)).mapKey, maps) : mapGroup(game.map);
  const title = mapLabel(map, maps);
  const label = title === "Unknown map" && header.mapRef ? header.mapRef : title;
  return {blob:file, name:file.name, frames:header.frames, thumb:header.thumb, names, map, label,
    mapChanged:expected !== map};
}
export async function attach(game,file) {
  const record = await prepare(game,file);
  if (record.mapChanged || record.names.length !== game.players.length) throw Error("Choose the original replay for this saved match.");
  record.teamTroops = draftTroops(game.players, await queuedTroops(record), historySamples);
  await attachment(game,record);
  await thumbnail(game,record,{key:game.map,replay:new Uint8Array(await file.arrayBuffer())});
}

export function modal(title,html) {
  const dialog = document.createElement("dialog");
  dialog.className = "rs rs-dialog";
  dialog.innerHTML = `<section><header><h2></h2><button type="button" class="dr-icon" aria-label="Close">${ICONS.close}</button></header>${html}</section>`;
  dialog.setAttribute("aria-label", title);
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector(".dr-icon").onclick = () => dialog.close();
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
