import { mode } from "./preview.js";
import { mapGroup, mapVariants } from "../../shared/map-codes.js";
// What the Drafting page knows about maps and drafts.
//
// Maps come from two places, as the map editor of More of Dots takes them:
//   - shared replays: every map the share worker's free-for-alls of one size were
//     played on (share/src/listing.js), newest first, with the official maps of that
//     size no one has shared a replay of yet;
//   - files the visitor uploads: a replay (.rep), which gives the map it was played
//     on, or a map file (.txt) from the game's map_editor folder. Uploads are kept in
//     this browser.
// Every map is opened as a replay: an official map's layout comes from the engine's
// deployment catalog (src/play/catalog.js), a custom map's from its replay, and a map
// file is recorded the way a custom replay records its map.
import { usesDots } from "../../shared/unit-art.js";
import { listShared, fetchShared } from "../share.js";
import { identityPicture, mapIdentity, mapLabel, publishedMaps } from "../sharing.js";
import { mapReplay, officialMaps } from "../../play/catalog.js";
import { details, replayText } from "../../../share/src/replay.js";

export const COLOURS = 10;
/** The free-for-all sizes the map picker has a tab for, largest first. */
export const FFA_SIZES = [10, 8, 6];

/** World size for a map image, as the engine sizes it (engine/replay-sim/src/replay.rs). */
const worldSize = (width) => (width === 960 ? [1600, 900] : width === 3840 ? [3840, 2160] : [1920, 1080]);

const lists = new Map();
/** The maps of shared free-for-alls for `players`: `{ key, label, count, latest, players, picture }`. */
export function ffaMaps(players) {
  if (!lists.has(players)) {
    const loading = (async () => {
      const [published, catalog] = await Promise.all([publishedMaps(), officialMaps()]);
      const found = new Map();
      try {
        for (let offset = 0, total = Infinity; offset < total && offset < 480; offset += 48) {
          const page = await listShared({ modes: `${players}P`, sort: "newest", limit: 48, offset });
          total = page.total;
          for (const replay of page.replays) {
            const key = mapIdentity(replay.mapKey, published);
            if (!key) continue;
            const entry = found.get(key);
            if (entry) entry.count++;
            else found.set(key, { key, count: 1, latest: replay.id, players: replay.players });
          }
          if (!page.replays.length) break;
        }
      } catch {
        // Without the list, the official maps of this size are still there to draft on.
      }
      // Official maps of this size no one has shared a replay of yet come last.
      for (const map of catalog.filter((m) => m.sides === players)) {
        const key = `vanilla:${map.path}`;
        if (!found.has(key)) found.set(key, { key, count: 0, latest: null, players: [] });
      }
      return [...found.values()].map((entry) => ({
        ...entry,
        get label() { return mapLabel(entry.key, published); },
        picture: identityPicture(entry.key, published),
      }));
    })();
    lists.set(players, loading);
    loading.catch(() => lists.delete(players));
  }
  return lists.get(players);
}

/** The official map a replay names (by its image or its number), from the catalog. */
async function official(ref) {
  const published = await publishedMaps();
  const key = String(ref).startsWith("vanilla:") ? String(ref) : mapIdentity(`vanilla:${String(ref).replaceAll("\\", "/").toLowerCase()}`, published);
  const path = key?.slice(8);
  return (await officialMaps()).find((m) => m.path === path) ?? null;
}

/** The replay a map is opened from, as bytes. */
export async function mapBytes(entry) {
  if (entry.replay) return entry.replay;
  if (entry.key.startsWith("vanilla:")) {
    const map = await official(entry.key);
    if (!map) throw new Error("This map's starting positions are not known.");
    return mapReplay(map);
  }
  const blob = entry.latest && (await fetchShared(entry.latest));
  if (!blob) throw new Error("The replay this map comes from is no longer shared.");
  return new Uint8Array(await blob.arrayBuffer());
}

const image = (src) =>
  new Promise((resolve, reject) => {
    const element = new Image();
    element.crossOrigin = "anonymous";
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error("The map's picture could not be loaded."));
    element.src = src;
  });

const points = (list) => (Array.isArray(list) ? list.filter((p) => Array.isArray(p) && p.length >= 2).map(([x, y]) => [Number(x), Number(y)]) : []);

const layouts = new Map();
/** A map's picture, world size, units, cities and bridges, for its card. */
export function mapLayout(entry) {
  if (!layouts.has(entry.key)) {
    const loading = (async () => {
      let raw = null,
        src;
      if (!entry.key.startsWith("vanilla:")) {
        const root = JSON.parse((await replayText(await mapBytes(entry))) ?? "null");
        const map = root?.map ?? root?.custom_map;
        if (map && typeof map === "object" && map.map_surface) {
          raw = map;
          src = `data:image/png;base64,${map.map_surface}`;
        } else if (map !== undefined && map !== null) {
          // A replay of an official map names it.
          const named = await official(typeof map === "object" ? map.path : map);
          if (named) (raw = named.layout), (src = identityPicture(`vanilla:${named.path}`, await publishedMaps()));
        }
        if (!raw) throw new Error("This replay does not record its map.");
      } else {
        const map = await official(entry.key);
        if (!map) throw new Error("This map's starting positions are not known.");
        raw = map.layout;
        src = entry.picture;
      }
      const picture = await image(src);
      const world = worldSize(picture.naturalWidth);
      // Count the original slots before padding to ten, including tank-only sides.
      const sides = Math.max(raw.infantry?.length ?? 0, raw.tanks?.length ?? 0, raw.motorised?.length ?? 0);
      const infantry = Array.from({ length: COLOURS }, (_, side) => {
        const units = points(raw.infantry?.[side]);
        return usesDots(sides) ? units.concat(points(raw.motorised?.[side])) : units;
      });
      const tanks = Array.from({ length: COLOURS }, (_, side) => points(raw.tanks?.[side]));
      const cities = points(raw.cities);
      const capitals = (raw.capitals ?? []).map(Number).filter((i) => cities[i]);
      const bridges = (raw.bridges ?? []).filter((b) => Array.isArray(b) && b.length === 2).map(points);
      return { picture, world, infantry, tanks, cities, capitals, bridges, sides };
    })();
    layouts.set(entry.key, loading);
    loading.catch(() => layouts.delete(entry.key));
  }
  return layouts.get(entry.key);
}

// Uploads.
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
// The game's names for its match modes by number of sides (src/play/catalog.js).
const modeForSides = (sides) => (sides <= 2 ? "1v1" : sides <= 4 ? `v${sides}` : "ffa");

/** A map from a file the visitor chose: a replay (.rep or .json) or a map file (.txt). */
export async function readUpload(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = await replayText(bytes);
  let root = null;
  try {
    root = JSON.parse(text ?? "null");
  } catch {
    // Neither a replay nor a map file.
  }
  if (!root || typeof root !== "object") throw new Error(`${file.name} is not a War of Dots replay or map.`);
  let replay = bytes,
    players = [];
  if (typeof root.map_surface === "string") {
    // A map file, recorded the way a custom replay records its map.
    const sides = Array.isArray(root.infantry) ? root.infantry.length : 2;
    replay = new TextEncoder().encode(JSON.stringify({ version: "1.4.1", mode: modeForSides(sides), map: root, end: 0 }));
  } else if (root.map !== undefined || root.custom_map !== undefined) {
    players = details(text).players;
  } else throw new Error(`${file.name} is not a War of Dots replay or map.`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", replay));
  return { key: `upload:${hex(digest.subarray(0, 12))}`, label: file.name.replace(/\.(rep|json|txt)$/i, ""), replay, players, count: 0, picture: null, upload: true, added: Date.now() };
}

// Uploaded maps are kept in this browser's IndexedDB, newest first.
const database = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open("wod-drafting", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("uploads", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const uploads = async (mode, work) => {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("uploads", mode),
      request = work(transaction.objectStore("uploads"));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = () => reject(transaction.error);
  });
};
export async function savedUploads() {
  try {
    const list = (await uploads("readonly", (store) => store.getAll())) ?? [];
    return list.map((entry) => ({ ...entry, replay: new Uint8Array(entry.replay) })).sort((a, b) => b.added - a.added);
  } catch {
    return [];
  }
}
export const keepUpload = (entry) => uploads("readwrite", (store) => store.put(entry)).catch(() => {});
export const forgetUpload = (key) => uploads("readwrite", (store) => store.delete(key)).catch(() => {});

/** A fresh draft: no names, and no one on a team. `sides` holds each colour's team:
 * 0 for team 1 (blue), 1 for team 2 (red), null for neither. */
export const emptyDraft = () => ({ names: new Array(COLOURS).fill(""), sides: new Array(COLOURS).fill(null) });

// Drafts are kept in this browser, one per map.
const STORE = mode ? "wod-drafting-" + mode : "wod-drafting";
export function loadDraft(key) {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    const draft = mapVariants(key).map(id => all.maps?.[id]).find(Boolean);
    if (draft && Array.isArray(draft.names) && draft.names.length === COLOURS)
      return { names: draft.names, sides: Array.isArray(draft.sides) && draft.sides.length === COLOURS ? draft.sides : emptyDraft().sides };
  } catch {
    // A draft that cannot be read starts afresh.
  }
  return emptyDraft();
}
/** Keeps a map's draft; `tab` is the map picker's tab the map is on. */
export function saveDraft(key, draft, tab) {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    all.maps = { ...all.maps, [key]: draft };
    all.last = key;
    if (tab !== undefined) all.lastTab = tab;
    localStorage.setItem(STORE, JSON.stringify(all));
  } catch {
    // Without storage, the draft lasts until the page is left.
  }
}
/** The map shown last, and the map picker's tab it is on. */
export function lastMap() {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return { key: mapGroup(all.last) ?? null, tab: all.lastTab ?? 10 };
  } catch {
    return { key: null, tab: 10 };
  }
}
