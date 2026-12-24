import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Miniflare } from "miniflare";
import { draftingOptions } from "./drafting-worker.mjs";
import worker from "../src/index.js";
import { CARD_VERSION } from "../../src/shared/preview-card.js";

test("an older app can share a fallback, but only the server can refresh the cached card", async t => {
  const mf = new Miniflare(draftingOptions(undefined, undefined, ["DB"]));
  t.after(() => mf.dispose());
  const DB = await mf.getD1Database("DB");
  await DB.exec("CREATE TABLE replays(id TEXT PRIMARY KEY,data BLOB,size INTEGER,owner TEXT,created INTEGER,players TEXT,frames INTEGER,version TEXT,mode TEXT,custom INTEGER,map TEXT,map_key TEXT,thumb BLOB,card BLOB,troops TEXT)");
  await DB.exec("CREATE TABLE draft_games(id TEXT PRIMARY KEY,card BLOB)");
  await DB.exec(readFileSync(new URL("../migrations/0014_server_cards.sql", import.meta.url), "utf8").replace(/^--.*$/gm, "").trim());
  const jpeg = n => new Uint8Array([255,216,255,n,255,217]);
  const captures = [];
  const env = { DB, UPLOADS: { limit: async () => ({ success: true }) }, BROWSER: {
    async quickAction(action, options) {
      captures.push([action, options.url]);
      return new Response(jpeg(captures.length));
    },
  } };
  const request = (path, init) => worker.fetch(new Request("https://example.org/" + path, init), env);
  const upload = await request("replays", { method: "POST", body: JSON.stringify({
    map: "55", player_names: ["A", "B"], end: 900, version: "1.5.1",
  }) });
  assert.equal(upload.status, 201);
  const { id, token } = await upload.json();
  const put = (type, body, auth = token) => request("replays/" + id + "/" + type, {
    method: "PUT", body, headers: { Authorization: "Bearer " + auth },
  });
  const path = "wod-replay-player/og/r/" + id;
  const image = async () => new Uint8Array(await (await request(path + ".jpg?v=1")).arrayBuffer());
  const lines = "[[1,2],[3,4]]";
  assert.equal((await put("card", jpeg(0), "invalid")).status, 401);
  assert.equal((await put("card", jpeg(0))).status, 204);
  assert.equal((await put("troops", "[[],[]]")).status, 400);
  assert.equal((await put("troops", lines)).status, 204);
  const info = await (await request(path + ".json")).json();
  assert.deepEqual(info.troops, JSON.parse(lines));
  assert.equal(info.label, "Zolamare 55");
  assert.equal(info.owner, undefined);
  assert.deepEqual(await image(), jpeg(1));
  assert.deepEqual(captures, [["screenshot", "https://aexer0e.dev/wod-replay-player/render.html?v=" + CARD_VERSION + "&id=" + id]]);
  assert.equal((await put("card", jpeg(0))).status, 204);
  assert.equal((await put("troops", lines)).status, 204);
  assert.deepEqual(await image(), jpeg(1));
  assert.equal((await put("troops", "[[5,6],[3,4]]")).status, 204);
  assert.deepEqual(await image(), jpeg(2));
  await DB.prepare("UPDATE replays SET card_version=0 WHERE id=?").bind(id).run();
  const errors = t.mock.method(console, "error", () => {});
  env.BROWSER.quickAction = async () => new Response(null, { status: 429 });
  assert.deepEqual(await image(), jpeg(2));
  assert.deepEqual(await image(), jpeg(2));
  assert.equal(errors.mock.callCount(), 1);
  assert.equal((await request("wod-replay-player/og/r/0000000000000000.jpg")).status, 404);
});
