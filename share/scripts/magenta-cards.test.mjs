import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Miniflare } from "miniflare";
import { draftingOptions } from "./drafting-worker.mjs";

test("only the previews of ten-player replays are drawn again, keeping the old image until then", async t => {
  const mf = new Miniflare(draftingOptions(undefined, undefined, ["DB"]));
  t.after(() => mf.dispose());
  const DB = await mf.getD1Database("DB");
  await DB.exec("CREATE TABLE replays(id TEXT PRIMARY KEY,players TEXT,card BLOB,card_version INTEGER,render_after INTEGER)");
  const add = (id, players) => DB.prepare("INSERT INTO replays VALUES(?,?,?,8,5)").bind(id, players, new Uint8Array([1])).run();
  const names = (count) => JSON.stringify(Array.from({ length: count }, (_, i) => `p${i}`));
  await add("ten", names(10));
  await add("nine", names(9));
  await add("duel", names(2));
  await add("unread", null);
  const sql = readFileSync(new URL("../migrations/0016_magenta_cards.sql", import.meta.url), "utf8");
  await DB.exec(sql.replace(/^--.*$/gm, "").replace(/\s*\n\s*/g, " ").trim());
  const { results } = await DB.prepare("SELECT id, card_version, render_after, length(card) card FROM replays ORDER BY id").all();
  assert.deepEqual(results.map((r) => [r.id, r.card_version, r.render_after, r.card]),
    [["duel", 8, 5, 1], ["nine", 8, 5, 1], ["ten", 0, 0, 1], ["unread", 8, 5, 1]]);
});
