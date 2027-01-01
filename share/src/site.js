// Serves the hosted site's pages at their paths, each with the link preview chat
// apps read: the site's page from GitHub Pages with a <base> naming the site's
// folder, its title, and Open Graph tags. The site build writes og/pages.json
// for static pages. Shared replay and draft cards live beside their recordings.
import { CARD_VERSION, clock, draftTeams, previewMap } from "../../src/shared/preview-card.js";
import { fetchMapCodes } from "../../src/shared/map-codes.js";
import { serveCard } from "./server-card.js";
import { invitePng } from "./invite.js";
import { describe } from "./listing.js";

export const SITE = "/wod-replay-player";
const NAME = "War of Dots Replays";
const HOME = { title: NAME, description: "Watch War of Dots replays in the browser." };
// The site's files, as opposed to its pages.
const FILES = /^(assets|engine|maps|tournaments|audio|og)\/|\.[a-z0-9]+$/i;
const ID = /^[0-9a-f]{16}$/;

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// og/pages.json, checked again every five minutes.
let index = null,
  indexAt = 0;
function pageIndex(origin) {
  if (!index || Date.now() - indexAt > 300_000) {
    indexAt = Date.now();
    index = fetch(`${origin}${SITE}/og/pages.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((data) => data ?? { pages: {}, aliases: {} });
  }
  return index;
}

const DRAFT = /^[0-9a-f-]{36}$/;
// Keep the last good registry if the map service is temporarily unreachable.
let codes = {}, refreshAt = 0;
async function previewLocation(details) {
  if (details.mapKey?.startsWith("custom:") && Date.now() >= refreshAt) {
    try {
      codes = await fetchMapCodes();
      refreshAt = Date.now() + 300_000;
    } catch {
      refreshAt = Date.now() + 30_000;
    }
  }
  return previewMap({ ...details, codes });
}

async function sharedPreview(env, id) {
  let row = await env.DB.prepare("SELECT players, frames, version, mode, custom, map, map_key AS mapKey, card IS NOT NULL AS card FROM replays WHERE id = ?").bind(id).first();
  if (!row) return null;
  if (!row.players || !row.mode) {
    const { data } = await env.DB.prepare("SELECT data FROM replays WHERE id = ?").bind(id).first();
    row = { ...row, ...await describe(env, id, data) };
  }
  const names = JSON.parse(row.players);
  const ffa = names.length > 2;
  const hill = row.mode?.startsWith("KOTH ");
  const mode = row.custom === 2 ? "Nations" : hill ? "King of the Hill" : row.mode;
  const location = await previewLocation({ mapKey: row.mapKey, ref: row.map, nations: mode === "Nations" });
  return {
    title: ffa ? names.length + (hill ? "-player King of the Hill" : "-player FFA") : names.join(" vs ") || "A shared replay",
    description: [ffa ? names.join(", ") : mode, location, row.frames && clock(row.frames), row.version && "v"+row.version].filter(Boolean).join(" · "),
    image: row.card || env.BROWSER ? "og/r/"+id+".jpg?v=" + CARD_VERSION : null,
  };
}

async function draftPreview(env, id, fallback) {
  const game = await env.DB.prepare("SELECT players, map, label, frames, card IS NOT NULL AS card FROM draft_games WHERE id = ?").bind(id).first();
  if (!game) return null;
  const teams = draftTeams(JSON.parse(game.players));
  const location = await previewLocation({ mapKey: game.map, label: game.label });
  return {
    title: teams.map(team => team[0].name).join(" vs ") + " · " + teams.map(t => t.length).join("v"),
    description: [location, clock(game.frames)].filter(Boolean).join(" · "),
    image: game.card || env.BROWSER ? "og/draft/"+id+".jpg?v=" + CARD_VERSION : fallback,
  };
}

export async function previewFor(url, origin, path, env) {
  const parts = path.split("/").filter(Boolean).map(part => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  const key = parts.join("/");
  const params = url.searchParams;
  if (parts[0] === "r" && ID.test(parts[1] ?? "")) {
    const shared = await sharedPreview(env, parts[1]);
    if (shared) return shared;
  }
  if (parts[0] === "mine" || parts[0] === "s") return HOME;
  const { pages, aliases } = await pageIndex(origin);
  if (parts[0] === "r") return pages.missing ?? HOME;
  if (key === "drafting" && params.has("match")) {
    const id = params.get("match");
    const preview = DRAFT.test(id) && await draftPreview(env, id, pages.drafting?.image);
    return preview || pages.missing || HOME;
  }
  if (key === "play" || key === "play.html") {
    const room = params.get("room");
    if (/^\d{4}$/.test(room) && pages["play?room"]) return {...pages["play?room"], image:"og/room/"+room+".png"};
    if (params.get("new") === "experiment") return pages["play?new=experiment"] ?? pages.play ?? HOME;
    if (params.has("from")) return pages["play?from"] ?? pages.play ?? HOME;
    return pages.play ?? HOME;
  }
  if (parts.length && Object.hasOwn(aliases, parts[0])) parts[0] = aliases[parts[0]];
  const route = parts.join("/");
  return Object.hasOwn(pages, route) ? pages[route] : pages[""] ?? HOME;
}

function withPreview(page, preview, url) {
  const image = preview.image ? `${url.origin}${SITE}/${preview.image}` : null;
  const meta = (attribute, name, content) => `<meta ${attribute}="${name}" content="${escape(content)}">`;
  const tags = [
    meta("property", "og:site_name", NAME),
    meta("property", "og:type", "website"),
    meta("property", "og:title", preview.title),
    meta("property", "og:description", preview.description),
    meta("property", "og:url", `${url.origin}${url.pathname}${url.search}`),
    meta("name", "theme-color", "#5a92c4"),
    meta("name", "twitter:card", image ? "summary_large_image" : "summary"),
    ...(image
      ? [meta("property", "og:image", image), meta("property", "og:image:width", "1200"), meta("property", "og:image:height", "630"), meta("name", "twitter:image", image)]
      : []),
  ].join("");
  const transformed = new HTMLRewriter()
    .on("head", {
      element(head) {
        head.prepend(`<base href="${SITE}/">`, { html: true });
        head.append(tags, { html: true });
      },
    })
    .on("title", { element: (title) => title.setInnerContent(preview.title === NAME ? NAME : `${preview.title} · ${NAME}`) })
    .on('meta[name="description"]', { element: (tag) => tag.setAttribute("content", preview.description) })
    .transform(page);
  const headers = new Headers(transformed.headers);
  headers.set("Cache-Control", "public, max-age=60");
  return new Response(transformed.body, { status: 200, headers });
}

export async function site(request, env) {
  const url = new URL(request.url);
  const origin = env.SITE_ORIGIN ?? url.origin;
  const pass = () => (env.SITE_ORIGIN ? fetch(new Request(`${origin}${url.pathname}${url.search}`, request)) : fetch(request));
  if (url.pathname === SITE) return Response.redirect(`${url.origin}${SITE}/${url.search}`, 301);
  const path = url.pathname.slice(SITE.length + 1);
  const room = /^og\/room\/(\d{4})\.png$/.exec(path);
  if (room) {
    const url = origin + SITE + "/og/";
    try {
      const [background, digits] = await Promise.all(["invite", "digits"].map(async name => (await fetch(url+name+".png")).arrayBuffer()));
      const image = invitePng(background, digits, room[1]);
      return new Response(image, {headers:{"Content-Type":"image/png","Cache-Control":"public, max-age=86400"}});
    } catch {
      return fetch(url + "invite.png");
    }
  }
  const card = /^og\/r\/([0-9a-f]{16})\.(jpg|json)$/.exec(path);
  const draft = /^og\/draft\/([a-f0-9-]{36})\.(jpg|json)$/.exec(path);
  if (card || draft) {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    const [, id, format] = draft || card;
    if (format === "jpg") return serveCard(env, id, !!draft);
    // Only data already public on the match and replay pages, never owner
    // credentials, binary recordings, or the result of the match.
    const row = await env.DB.prepare(draft
      ? "SELECT players, frames, map AS mapKey, label, COALESCE(card_troops,team_troops) AS totals FROM draft_games WHERE id=?"
      : "SELECT players, frames, map_key AS mapKey, map AS ref, version, custom, troops FROM replays WHERE id=?"
    ).bind(id).first();
    if (!row) return new Response("Not found", { status: 404 });
    const players = JSON.parse(row.players);
    const label = await previewLocation({ ...row, nations: row.custom === 2 });
    return Response.json({
      players, label, mapKey: row.mapKey, frames: row.frames, version: row.version,
      ...(draft ? { draft: players, teamTroops: JSON.parse(row.totals) } : { troops: JSON.parse(row.troops) }),
    }, { headers: { "Cache-Control": "no-store" } });
  }
  const play = path === "play" || path === "play.html";
  if ((request.method !== "GET" && request.method !== "HEAD") || (!play && FILES.test(path))) return pass();
  // Keep the multiplayer client as the document behind all play links.
  // Pages caches the directory URL independently of index.html. After a
  // deployment it can still point at deleted, content-hashed JS bundles.
  const document = play ? "play.html" : "index.html";
  const page = await fetch(origin + SITE + "/" + document, { cache: "no-store" });
  if (!page.ok) return page;
  let preview = HOME;
  try {
    preview = await previewFor(url, origin, path, env);
  } catch (error) {
    console.error(error);
  }
  return withPreview(page, preview, url);
}
