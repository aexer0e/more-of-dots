import { details, isReplay, replayText, fromBase64 } from "./replay.js";
import { replayEnd } from "../../src/shared/replay-events.js";

import { allowsDraw, DRAW, maxReplayBytes, replayNames, validTeamTroops, cardSamples, historySamples } from "../../src/shared/draft-replay.js";

// Both methods submit actual bytes. Never trust a filename, URL or client flag.
async function validReplay(file, roster) {
  if (!(file instanceof File) || !/\.rep$/i.test(file.name) || !file.size || file.size > maxReplayBytes) return false;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = await replayText(bytes);
  if (!isReplay(text)) return false;
  const { frames, players, surface, mapRef } = details(text);
  const names = replayNames(players);
  if (!frames || !names || names.length !== roster.length || (!surface && !mapRef)) return false;
  for (const player of roster) {
    if (!names[player.side]) return false;
    player.name = names[player.side];
  }
  if (!(Number(replayEnd(JSON.parse(text)).end) > 0)) return false;
  let map;
  if (surface) {
    const hash = await crypto.subtle.digest("SHA-256", fromBase64(surface));
    map = "custom:" + [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2,"0")).join("");
  } else map = "vanilla:" + mapRef.replaceAll("\\","/").toLowerCase();
  return { bytes, frames, map };
}

// Drafting Worker. DRAFT_ACCESS_CODE is a secret binding, never a site variable.
const reply = (status, data = {}, headers = {}) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store", ...headers },
});

// One gate per trusted client IP, shared by all journals. Synchronous check and
// cooldown update prevent concurrent submissions racing. No credentials stored.
export class DraftGate {
  constructor(_state, env) {
    this.env = env;
    this.until = 0;
  }
  fetch(request) {
    const code = this.env.DRAFT_ACCESS_CODE;
    if (!code || !/^[A-Za-z0-9_-]{1,128}$/.test(code)) return reply(503);
    const now = Date.now();
    if (now < this.until) return reply(429, {}, { "Retry-After": String(Math.ceil((this.until - now) / 1000)) });
    const provided = request.headers.get("Authorization");
    if (!provided) return reply(401);
    const padded = value => new TextEncoder().encode(value.padEnd(136, " "));
    if (!/^Bearer [A-Za-z0-9_-]{1,128}$/.test(provided) ||
        !crypto.subtle.timingSafeEqual(padded(provided), padded("Bearer " + code))) {
      this.until = now + 3000;
      return reply(403, {}, { "Retry-After": "3" });
    }
    return reply(200);
  }
}

// Stay below D1's per-row limit. D1 batches commit metadata and replay together.
const chunk = 1024 * 1024;
async function replayResponse(db, id) {
  const game = await db.prepare("SELECT size FROM draft_games WHERE id=?").bind(id).first();
  if (!game) return reply(404);
  let part = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      const row = await db.prepare("SELECT data FROM draft_replay_parts WHERE game_id=? AND part=?").bind(id,part++).first();
      controller.enqueue(new Uint8Array(row.data));
      if (part * chunk >= game.size) controller.close();
    },
  });
  return new Response(stream, {headers:{"Content-Type":"application/octet-stream","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}

async function results(request, env, db, live) {
  const url = new URL(request.url);
  if (!db || url.search) return reply(404);
  if (request.method === "POST") {
    if (request.headers.get("Origin") !== url.origin || !request.headers.get("Content-Type")?.startsWith("multipart/form-data;")) return reply(400);
    const ip = request.headers.get("CF-Connecting-IP");
    if (!ip || !env.DRAFT_ACCESS_CODE || !env.DRAFT_GATE) return reply(503);
    const gate = env.DRAFT_GATE.get(env.DRAFT_GATE.idFromName(ip));
    const check = await gate.fetch("https://gate/check", { headers: request.headers });
    if (!check.ok) return check;
    const form = await request.formData();
    const metadata = form.get("game");
    if (typeof metadata !== "string" || metadata.length > 8192) return reply(400);
    const { map, label, winner, players: input } = JSON.parse(metadata);
    if (!Array.isArray(input)) return reply(400);
    const players = input.map(({ side, team, captain }) => ({ side, name:"", team, captain: captain === true }));
    const valid = (s, length) => typeof s === "string" && s.trim() && s.length <= length;
    if (!valid(map, 512) || !valid(label, 256) ||
        !(winner === 0 || winner === 1 || (winner === DRAW && allowsDraw(players))) ||
        players.length > 10 ||
        new Set(players.map(p => p.side)).size !== players.length ||
        !players.every(p => Number.isInteger(p.side) && p.side >= 0 && p.side < 10 && [0,1].includes(p.team)) ||
        ![0,1].every(t => players.some(p => p.team === t && p.captain === true) && players.filter(p => p.team === t && p.captain).length === 1)) return reply(400);
    if (form.getAll("replay").length !== 1) return reply(422);
    const replay = await validReplay(form.get("replay"), players);
    if (!replay) return reply(422);
    // The site resolves official aliases (numbers, basenames) to catalog keys.
    const ref = replay.map.slice(8);
    const alias = /^\d+$/.test(ref)
      ? new RegExp(`^vanilla:(?:assets/(?:zolamare|fahero|eronion|custom)_maps/)?map${ref}\\.png$`).test(map)
      : map === "vanilla:" + ref.split("/").pop();
    const key = replay.map.startsWith("vanilla:") && alias ? map : replay.map;
    const title = key === map ? label : key.startsWith("custom:") ? "#" + key.slice(7,17) : key.slice(8);
    const fields = [Date.now(), key, title, winner, JSON.stringify(players)];
    if (live) {
      const id = crypto.randomUUID();
      const {bytes, frames} = replay;
      const picture = form.get("card");
      const jpeg = picture instanceof File && picture.size <= 512 * 1024 ? new Uint8Array(await picture.arrayBuffer()) : null;
      const card = jpeg?.[0] === 0xff && jpeg[1] === 0xd8 && jpeg[2] === 0xff ? jpeg.buffer : null;
      // The two team histories are optional, like the JPEG. Keep the index
      // bounded and allow older clients to keep submitting recordings.
      function history(name, limit) {
        const series = form.get(name);
        if (typeof series === "string" && series.length <= 20 * limit + 32) {
          try {
            const lines = JSON.parse(series);
            if (validTeamTroops(lines, limit)) return JSON.stringify(lines);
          } catch { /* A bad chart must not discard a verified recording. */ }
        }
        return null;
      }
      const writes = [db.prepare("INSERT INTO draft_games(id,saved,map,label,winner,players,frames,size,card,team_troops,card_troops) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id,...fields,frames,bytes.length,card,history("troops", historySamples),history("cardTroops", cardSamples))];
      for (let i=0; i<bytes.length; i+=chunk) {
        writes.push(db.prepare("INSERT INTO draft_replay_parts(game_id,part,data) VALUES(?,?,?)")
          .bind(id,i/chunk,bytes.slice(i,i+chunk).buffer));
      }
      await db.batch(writes);
    } else await db.prepare("INSERT INTO games(saved,map,label,winner,players) VALUES(?,?,?,?,?)").bind(...fields).run();
  } else if (request.method !== "GET") return reply(405);
  const { results } = await db.prepare(live
    ? "SELECT id,saved,map,label,winner,players,frames,team_troops AS teamTroops FROM draft_games ORDER BY saved DESC"
    : "SELECT * FROM games ORDER BY id DESC").all();
  return reply(200, results.map(g => ({ ...g, players: JSON.parse(g.players), teamTroops: g.teamTroops ? JSON.parse(g.teamTroops) : undefined })));
}

export async function draftResults(request, env) {
  const url = new URL(request.url);
  const file = /^\/wod-replay-player\/api\/drafts\/([a-f0-9-]{36})\.rep$/.exec(url.pathname);
  if (file && request.method === "GET" && !url.search) return replayResponse(env.DB,file[1]);
  if (url.pathname !== "/wod-replay-player/api/drafts") return reply(404);
  try { return await results(request, env, env.DB, true); }
  catch { return reply(400); }
}

// Standalone Miniflare entry point. Production only imports draftResults and DraftGate.
export default {
  async fetch(request, env) {
    if (env.DB) return draftResults(request, env);
    const key = new URL(request.url).pathname.match(/^\/draft-results\/(journal|tests|samples)$/)?.[1];
    try { return await results(request, env, env[key], false); }
    catch { return reply(400); }
  },
};
