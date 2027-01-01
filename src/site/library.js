// Replays a visitor adds are kept in this browser's IndexedDB. They are uploaded
// only when the visitor shares one (share.js); `shared` then holds the token that
// stops sharing it. A replay is stored once, under the start of its SHA-256, with
// the details the home page shows so the list never has to open the files.
import { HILL_MODE, matchType } from "../replays/filters";
import { needsHillCheck, needsMountainRefresh, needsSupplyRefresh } from "../replays/troop-lines";
import { isNationsGame, NATIONS_MODE, nationCell, nationsKey } from "../shared/nations.js";
import { needsEventRefresh, replayFrames } from "../shared/replay-events.js";
const DATABASE = "wod-replays",
  STORE = "replays";

let database;
function open() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}
async function run(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
  });
}

// Keep the replay and its sharing token. Only the lines and preview need to be
// regenerated when this browser next shows the replay.
function dropLines(record) {
  delete record.troops;
  if (record.shared) {
    delete record.shared.troops;
    delete record.shared.card;
  }
}
function currentRecord(record) {
  if (record && (needsSupplyRefresh(record) || needsMountainRefresh(record) || needsEventRefresh(record))) dropLines(record);
  return record;
}
export const listReplays = () => run("readonly", (store) => store.getAll()).then((records) => records.map(currentRecord));
export const getReplay = (id) => run("readonly", (store) => store.get(id)).then(currentRecord);
export const removeReplay = (id) => run("readwrite", (store) => store.delete(id));
export const saveReplay = (record) => run("readwrite", (store) => store.put(record));

async function text(bytes) {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

/// The players, length, version, match format and map of a replay, read without simulating it.
export async function readHeader(bytes) {
  let replay;
  try {
    replay = JSON.parse(await text(bytes));
  } catch {
    throw new Error("This is not a War of Dots replay.");
  }
  if (!replay || typeof replay !== "object" || !("map" in replay || "custom_map" in replay))
    throw new Error("This is not a War of Dots replay.");
  const map = replay.map && typeof replay.map === "object" ? replay.map : replay.custom_map;
  const teams = (replay.player_usernames ?? replay.player_names ?? []).map((team) =>
    (Array.isArray(team) ? team : [team]).map((player) => (typeof player === "string" ? player : player?.username ?? "")),
  );
  const surface = typeof map?.map_surface === "string" ? map.map_surface : null;
  const nations = Boolean(surface) && isNationsGame(replay.mode, map);
  // Told apart as More of Dots tells maps apart (sharing.js, mapIdentity): a Nations
  // map by its cell on the world map, when it can be placed, any other by its picture.
  let mapKey = null;
  if (surface) {
    try {
      const image = Uint8Array.from(atob(surface), (c) => c.charCodeAt(0));
      const cell = nations ? await nationCell(image, replay.mode === NATIONS_MODE).catch(() => null) : null;
      mapKey = cell ? nationsKey(cell)
        : `custom:${[...new Uint8Array(await crypto.subtle.digest("SHA-256", image))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    } catch {
      mapKey = null;
    }
  }
  // Official maps are only named: by their image in the game (assets/fahero_maps/map4.png) or by number.
  const named = replay.map && typeof replay.map === "object" ? replay.map.path : replay.map;
  return {
    players: teams.map((team) => team.join(" & ")),
    version: replay.version ?? null,
    blitzChecked: true,
    eventsChecked: true,
    kothChecked: true,
    hill: replay.mode === HILL_MODE,
    frames: replayFrames(replay),
    mode: matchType(typeof replay.mode === "string" ? replay.mode : null, teams.length, Math.max(1, ...teams.map((team) => team.length))),
    custom: Boolean(surface),
    // The kind of map, as the Map filter shows it: vanilla, custom or nations.
    kind: surface ? (nations ? "nations" : "custom") : "vanilla",
    thumb: surface ? `data:image/png;base64,${surface}` : null,
    mapRef: !surface && (typeof named === "string" || typeof named === "number") ? String(named).trim() : null,
    mapKey: mapKey ?? (!surface && (typeof named === "string" || typeof named === "number") && String(named).trim()
      ? `vanilla:${String(named).trim().replaceAll("\\", "/").toLowerCase()}` : null),
  };
}

/// Adds the details later versions of the site read to a replay kept by an earlier one.
export async function refreshDetails(record) {
  const unchecked = needsHillCheck(record);
  const updated = { ...record, ...(await readHeader(new Uint8Array(await record.blob.arrayBuffer()))) };
  if (unchecked && updated.hill) dropLines(updated);
  await saveReplay(updated);
  return updated;
}

/// Keeps a replay file, with any `extra` fields. Resolves to `{ record, added }`;
/// `added` is false when the same file was already kept.
export async function addReplay(file, extra = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const id = [...digest.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const existing = await getReplay(id);
  if (existing) return { record: existing, added: false };
  const record = { id, name: file.name, size: bytes.length, added: Date.now(), ...(await readHeader(bytes)), ...extra, blob: new Blob([bytes]) };
  await saveReplay(record);
  // Ask the browser not to clear the library when it runs low on space.
  void navigator.storage?.persist?.().catch(() => {});
  return { record, added: true };
}
