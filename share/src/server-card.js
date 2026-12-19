import { CARD_VERSION } from "../../src/shared/preview-card.js";

const maxBytes = 512 * 1024;
const renderOrigin = "https://aexer0e.dev/wod-replay-player/render.html";

async function capture(browser, id) {
  // The origin and options are fixed. Only validated, public replay IDs enter
  // the URL. A missing map, failed font load or older page never marks ready.
  const result = await browser.quickAction("screenshot", {
    url: renderOrigin + "?v=" + CARD_VERSION + "&id=" + id,
    viewport: { width: 1200, height: 630, deviceScaleFactor: 1 },
    gotoOptions: { waitUntil: "domcontentloaded", timeout: 8000 },
    waitForSelector: { selector: "canvas#ready", visible: true, timeout: 10000 },
    selector: "canvas#ready",
    screenshotOptions: { type: "jpeg", quality: 87 },
  });
  if (!result.ok) throw Error("Browser returned " + result.status);
  const bytes = new Uint8Array(await result.arrayBuffer());
  if (bytes.length > maxBytes || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 ||
      bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw Error("Invalid preview image");
  return bytes;
}

function picture(row) {
  if (!row) return new Response("Not found", { status: 404 });
  if (!row.card) return new Response("Preview pending", {
    status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" },
  });
  return new Response(new Uint8Array(row.card), { headers: {
    "Content-Type": "image/jpeg",
    "Cache-Control": row.card_version >= CARD_VERSION ? "public, max-age=86400" : "no-store",
  } });
}

export async function serveCard(env, id, draft) {
  const table = draft ? "draft_games" : "replays";
  const read = () => env.DB.prepare("SELECT card, card_version, render_after FROM " + table + " WHERE id=?").bind(id).first();
  const saved = await read();
  if (!saved || saved.card_version >= CARD_VERSION || !env.BROWSER) return picture(saved);

  // One render per stale image, even across isolates. A failed attempt leaves
  // a short cooldown. A late troop upload clears the lease and invalidates
  // the in-flight output, so it cannot replace a newer picture.
  const now = Date.now(), lease = now + 30000;
  if (saved.render_after > now) return picture(saved);
  const claim = await env.DB.prepare("UPDATE " + table +
    " SET render_after=? WHERE id=? AND card_version<? AND render_after<=?")
    .bind(lease, id, CARD_VERSION, now).run();
  if (!claim.meta.changes) return picture(await read());
  try {
    const bytes = await capture(env.BROWSER, id);
    const result = await env.DB.prepare("UPDATE " + table +
      " SET card=?, card_version=?, render_after=0 WHERE id=? AND render_after=? AND card_version<?")
      .bind(bytes, CARD_VERSION, id, lease, CARD_VERSION).run();
    if (result.meta.changes) return picture({ card: bytes, card_version: CARD_VERSION });
  } catch (error) {
    console.error("Preview render failed", id, error.message);
  }
  return picture(await read());
}
