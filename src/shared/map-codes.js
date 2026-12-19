import aliases from "./map-aliases.json" with { type: "json" };

// Only full PNG hashes verified with scripts/verify-map-alias.py are grouped.
// Never infer equivalence from a short label or a mutable registry code.
export function mapGroup(key) {
  return Object.hasOwn(aliases, key) ? aliases[key] : key;
}

export function mapVariants(key) {
  const group = mapGroup(key);
  return [group, ...Object.keys(aliases).filter(alias => aliases[alias] === group)];
}

export const mapHub = (import.meta.env?.VITE_MAP_HUB_API || "https://wod-nations-map.moreofdots.workers.dev").replace(/\/+$/, "");
const storageKey = "wod-map-codes-v1:" + mapHub;
const validPair = ([hash, code]) => /^[0-9a-f]{64}$/.test(hash) && typeof code === "string" && /^\d{1,10}$/.test(code);
const valid = codes => codes && typeof codes === "object" && !Array.isArray(codes) && Object.entries(codes).every(validPair);
const listeners = new Set();
let codes = {}, pending = {}, etag = "", version = "", initial;

export function onMapCodesChanged(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function mapCodeLabel(key, fallback, registry = codes) {
  if (!key?.startsWith("custom:") || key.length !== 71) return fallback;
  const hash = mapGroup(key).slice(7);
  return Object.hasOwn(registry, hash) ? registry[hash] : fallback;
}

// Server-side previews have no browser cache or periodic refresh timer.
export async function fetchMapCodes() {
  const response = await fetch(mapHub + "/v1/map-codes", { signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw Error("Map registry unavailable");
  const { codes } = await response.json();
  if (!valid(codes)) throw Error("Invalid map registry");
  return codes;
}

export function codeKeys(query) {
  const text = query.trim().replace(/^#/, "");
  if (!/^\d+$/.test(text)) return [];
  return [...new Set(Object.keys(codes).filter(hash => codes[hash].includes(text))
    .sort((a,b) => Number(codes[b] === text) - Number(codes[a] === text))
    .flatMap(hash => mapVariants("custom:" + hash)))];
}

function save(changed) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ codes, pending, version, etag }));
  } catch { /* Private browsing or full storage: keep the in-memory copy. */ }
  if (changed) for (const notify of listeners) notify();
}

// Verify the decoded, unmodified PNG bytes, just like the native replay index.
export async function rememberMapCode({ code, mapHash, map }) {
  if (typeof code !== "string" || !/^\d{1,10}$/.test(code)) return;
  let hash;
  try {
    const raw = atob(map.map_surface.replace(/^data:image\/png;base64,/i, ""));
    const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
    if (!bytes.length) return;
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  } catch { return; }
  if ((mapHash != null && mapHash !== hash) || codes[hash] === code) return;
  pending[hash] = codes[hash] = code;
  save(true);
}

async function check() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(mapHub + "/v1/map-codes", {
      signal:controller.signal, cache:"no-store", headers:etag ? { "If-None-Match":etag } : {},
    });
    if (response.status === 304 || !response.ok) return;
    const data = await response.json();
    if (typeof data?.version !== "string" || !data.version || !valid(data.codes)) return;
    if (/^\d+$/.test(version) && /^\d+$/.test(data.version) && BigInt(data.version) < BigInt(version)) return;
    // An import can race an older snapshot. Keep it until the hub acknowledges it.
    for (const hash of Object.keys(pending)) {
      if (Object.hasOwn(data.codes, hash)) delete pending[hash];
    }
    const next = { ...data.codes, ...pending };
    const changed = Object.keys(next).length !== Object.keys(codes).length ||
      Object.keys(next).some(hash => codes[hash] !== next[hash]);
    codes = next;
    version = data.version;
    etag = response.headers.get("ETag") || "";
    save(changed);
  } catch { /* Offline, timed out, or invalid response. Keep the last good snapshot. */ }
  finally { clearTimeout(timeout); }
}

export function initMapCodes() {
  if (initial) return initial;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (valid(saved?.codes) && valid(saved.pending) && typeof saved.etag === "string") {
      ({ codes, pending, etag, version } = saved);
    }
  } catch { /* No usable cache. */ }
  const first = check();
  // Cached labels are usable synchronously. Only cold starts wait for the network.
  initial = Object.keys(codes).length ? Promise.resolve() :
    Promise.race([first, new Promise(resolve => setTimeout(resolve, 1800))]);
  setInterval(check, 60 * 60 * 1000);
  return initial;
}
