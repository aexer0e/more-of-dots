// Keeps the replays visitors of the hosted player and users of the desktop app
// choose to share, so a link can open them on any device. A replay is stored under the first 16 hex characters of
// its SHA-256, the same id the site's library gives it.
//   POST   /replays      body: the .rep file   → { id, token }  (no token if it was already shared)
//   GET    /replays      every shared replay, sorted and filtered (listing.js)
//   GET    /replays/<id>                       → the .rep file
//   GET    /replays/<id>/thumb                 → its custom map's picture (PNG)
//   GET    /replays/suggest?q=                 players and maps for the search (listing.js)
//   PUT    /replays/<id>/troops Authorization: Bearer <token>, body: each side's troops, the lines of its card
//   DELETE /replays/<id> Authorization: Bearer <token>
//   PUT    /replays/<id>/card Authorization: Bearer <token>, body: the JPEG its link preview shows
// It also downloads replays from links, such as Discord attachments, which most sites
// do not let a page read. It only ever returns a replay, so it cannot be used to
// download anything else:
//   GET    /fetch?url=<link>  → the .rep file
// It also hosts matches continued from a replay (match.js):
//   GET    /matches/new, /matches/<code>  (WebSocket)
// On aexer0e.dev it serves the site's pages with their link previews (site.js), and
// the leaderboard the site shows, shared by every visitor (leaderboard.js):
//   GET    <site>/api/v1/leaderboard, <site>/api/v1/leaderboard/refresh
import { isReplay, MAX_SIZE, replayText } from "./replay.js";
import { columns, list, suggest, thumb, troopsOf } from "./listing.js";
import { site, SITE } from "./site.js";
import { leaderboard } from "./leaderboard.js";
import { isCode, MatchRoom, newCode } from "./match.js";

import { draftResults, DraftGate } from "./drafting.js";
export { MatchRoom, DraftGate };

const MAX_CARD = 512 << 10;
// The site, local development, and the desktop app's window (tauri.localhost on
// Windows, tauri://localhost on macOS).
const ORIGINS = /^(https:\/\/aexer0e\.dev|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?|https?:\/\/tauri\.localhost|tauri:\/\/localhost)$/;
const ID = /^[0-9a-f]{16}$/;
const DISCORD = /^(cdn\.discordapp\.com|media\.discordapp\.net)$/;

/// The body of a response, or null when it is larger than MAX_SIZE.
async function readLimited(response) {
  if (Number(response.headers.get("Content-Length")) > MAX_SIZE) return null;
  const parts = [];
  let total = 0;
  for await (const part of response.body ?? []) {
    total += part.length;
    if (total > MAX_SIZE) return null;
    parts.push(part);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) bytes.set(part, at), (at += part.length);
  return bytes;
}

const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const sha256 = async (data) => new Uint8Array(await crypto.subtle.digest("SHA-256", data));

function respond(request, body, status = 200, headers = {}) {
  const origin = request.headers.get("Origin") ?? "";
  const cors = ORIGINS.test(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400" }
    : {};
  const json = body !== null && !(body instanceof Uint8Array);
  return new Response(json ? JSON.stringify(body) : body, {
    status,
    headers: { Vary: "Origin", ...(json ? { "Content-Type": "application/json" } : {}), ...cors, ...headers },
  });
}
const failure = (request, status, error) => respond(request, { error }, status);

async function upload(request, env) {
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await env.UPLOADS.limit({ key: address })).success)
    return failure(request, 429, "Too many replays shared at once. Try again in a minute.");
  if (Number(request.headers.get("Content-Length")) > MAX_SIZE) return failure(request, 413, "This replay is too large to share.");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_SIZE) return failure(request, 413, "This replay is too large to share.");
  const text = bytes.length ? await replayText(bytes) : null;
  if (!isReplay(text)) return failure(request, 400, "This is not a War of Dots replay.");
  const id = hex((await sha256(bytes)).slice(0, 8));
  if (await env.DB.prepare("SELECT 1 FROM replays WHERE id = ?").bind(id).first()) return respond(request, { id });
  const token = hex(crypto.getRandomValues(new Uint8Array(16)));
  const owner = hex(await sha256(new TextEncoder().encode(token)));
  const c = await columns(text);
  const { meta } = await env.DB.prepare(
    "INSERT INTO replays (id, data, size, owner, created, players, frames, version, mode, custom, map, map_key, thumb) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
  )
    .bind(id, bytes, bytes.length, owner, Date.now(), c.players, c.frames, c.version, c.mode, c.custom, c.map, c.mapKey, c.thumb)
    .run();
  return meta.changes ? respond(request, { id, token }, 201) : respond(request, { id });
}

/// Downloads a replay from a link. Only files up to MAX_SIZE that are replays are returned.
async function fetchLink(request, env, link) {
  let url;
  try {
    url = new URL(link ?? "");
  } catch {
    return failure(request, 400, "That is not a link.");
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.hostname === new URL(request.url).hostname)
    return failure(request, 400, "That is not a link.");
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await env.UPLOADS.limit({ key: `fetch:${address}` })).success)
    return failure(request, 429, "Too many links opened at once. Try again in a minute.");
  let response;
  try {
    response = await fetch(url);
  } catch {
    return failure(request, 502, "Could not download this link.");
  }
  if (!response.ok)
    return DISCORD.test(url.hostname)
      ? failure(request, 404, "This link has expired or the file was removed. Copy the link from Discord again.")
      : failure(request, 404, "Could not download this link.");
  const bytes = await readLimited(response);
  if (!bytes) return failure(request, 413, "This file is too large to be a replay.");
  if (!bytes.length || !isReplay(await replayText(bytes))) return failure(request, 400, "This is not a War of Dots replay.");
  return respond(request, bytes, 200, { "Content-Type": "application/octet-stream" });
}

async function download(request, env, id) {
  const row = await env.DB.prepare("SELECT data FROM replays WHERE id = ?").bind(id).first();
  if (!row) return failure(request, 404, "This replay is no longer shared.");
  return respond(request, new Uint8Array(row.data), 200, { "Content-Type": "application/octet-stream", "Cache-Control": "public, max-age=300" });
}

/// The hash of the sharer's token a request carries, or null.
async function ownerOf(request) {
  const token = /^Bearer ([0-9a-f]{32})$/.exec(request.headers.get("Authorization") ?? "")?.[1];
  return token ? hex(await sha256(new TextEncoder().encode(token))) : null;
}

async function addCard(request, env, id) {
  const owner = await ownerOf(request);
  if (!owner) return failure(request, 401, "Only the browser that shared this replay can add its picture.");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_CARD) return failure(request, 413, "This picture is too large.");
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return failure(request, 400, "The picture must be a JPEG.");
  // Older apps upload their own JPEG after sharing. It can fill an empty
  // fallback slot, but must never replace a server-rendered image.
  const { meta } = await env.DB.prepare("UPDATE replays SET card = COALESCE(card, ?) WHERE id = ? AND owner = ?").bind(bytes, id, owner).run();
  return meta.changes ? respond(request, null, 204) : failure(request, 404, "This replay is no longer shared.");
}

/// Keeps a replay's troop lines, sent by the browser or app that shared it.
async function addTroops(request, env, id) {
  const owner = await ownerOf(request);
  if (!owner) return failure(request, 401, "Only the browser that shared this replay can add its lines.");
  const text = await request.text();
  if (text.length > 4096) return failure(request, 413, "These lines are too long.");
  let troops;
  try {
    troops = troopsOf(JSON.parse(text));
  } catch {
    troops = null;
  }
  // Players from before War of Dots 1.5.3 send lines without points for its replays.
  // Refused, they send them again once updated.
  if (troops && troops !== "[]" && !/\d/.test(troops)) troops = null;
  if (!troops) return failure(request, 400, "Send each side's troops as lists of whole numbers.");
  // A crawler may have requested the image before the owner's chart arrived.
  const { meta } = await env.DB.prepare(
    "UPDATE replays SET troops=?1, card_version=CASE WHEN troops IS ?1 THEN card_version ELSE 0 END, " +
    "render_after=CASE WHEN troops IS ?1 THEN render_after ELSE 0 END WHERE id=?2 AND owner=?3"
  ).bind(troops, id, owner).run();
  return meta.changes ? respond(request, null, 204) : failure(request, 404, "This replay is no longer shared.");
}

async function remove(request, env, id) {
  const owner = await ownerOf(request);
  if (!owner) return failure(request, 401, "Only the browser that shared this replay can stop sharing it.");
  const { meta } = await env.DB.prepare("DELETE FROM replays WHERE id = ? AND owner = ?").bind(id, owner).run();
  return meta.changes ? respond(request, null, 204) : failure(request, 404, "This replay is no longer shared.");
}

export default {
  async fetch(request, env, ctx) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname.startsWith(`${SITE}/api/drafts`)) return draftResults(request, env);
    if (pathname.startsWith(`${SITE}/api/`)) return leaderboard(request, env, ctx, pathname.slice(SITE.length + 4), searchParams);
    if (pathname === SITE || pathname.startsWith(`${SITE}/`)) return site(request, env);
    const [, collection, id, extra, more] = pathname.split("/");
    if (request.method === "OPTIONS") return respond(request, null, 204);
    if (collection === "matches" && extra === undefined) {
      if (request.headers.get("Upgrade") !== "websocket") return failure(request, 426, "Expected a WebSocket.");
      const origin = request.headers.get("Origin");
      if (origin && !ORIGINS.test(origin)) return failure(request, 403, "Not allowed.");
      const creating = id === "new";
      if (!creating && !isCode(id)) return failure(request, 404, "This room does not exist.");
      const code = creating ? newCode() : id;
      const headers = new Headers(request.headers);
      headers.set("X-Room-Code", code);
      headers.set("X-Room-Create", creating ? "1" : "0");
      return env.MATCHES.get(env.MATCHES.idFromName(code)).fetch(new Request(request, { headers }));
    }
    if (collection === "fetch" && id === undefined)
      return request.method === "GET" ? await fetchLink(request, env, searchParams.get("url")).catch((error) => {
        console.error(error);
        return failure(request, 502, "Could not download this link.");
      }) : failure(request, 405, "Method not allowed.");
    if (collection !== "replays" || more !== undefined || (extra !== undefined && extra !== "card" && extra !== "thumb" && extra !== "troops"))
      return failure(request, 404, "Not found.");
    try {
      if (id === undefined || id === "") {
        if (request.method === "POST") return await upload(request, env);
        if (request.method === "GET") return respond(request, await list(env, ctx, searchParams), 200, { "Cache-Control": "public, max-age=15" });
        return failure(request, 405, "Method not allowed.");
      }
      if (id === "suggest" && extra === undefined)
        return request.method === "GET"
          ? respond(request, await suggest(env, searchParams), 200, { "Cache-Control": "public, max-age=15" })
          : failure(request, 405, "Method not allowed.");
      if (!ID.test(id)) return failure(request, 404, "This replay is no longer shared.");
      if (extra === "card") return request.method === "PUT" ? await addCard(request, env, id) : failure(request, 405, "Method not allowed.");
      if (extra === "troops") return request.method === "PUT" ? await addTroops(request, env, id) : failure(request, 405, "Method not allowed.");
      if (extra === "thumb") {
        if (request.method !== "GET") return failure(request, 405, "Method not allowed.");
        const picture = await thumb(env, id);
        return picture
          ? respond(request, picture, 200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable" })
          : failure(request, 404, "This replay has no map picture.");
      }
      if (request.method === "GET") return await download(request, env, id);
      if (request.method === "DELETE") return await remove(request, env, id);
      return failure(request, 405, "Method not allowed.");
    } catch (error) {
      console.error(error);
      return failure(request, 500, "The replay service is not available right now.");
    }
  },
};
