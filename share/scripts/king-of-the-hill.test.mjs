import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Miniflare } from "miniflare";
import { draftingOptions } from "./drafting-worker.mjs";
import { describe, list } from "../src/listing.js";

const migration = (name) => readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8").replace(/^--.*$/gm, "").replace(/\s*\n\s*/g, " ").trim();

test("King of the Hill games shared as 1v1 or FFA are relabelled, and only their cards drawn again", async t => {
  const mf = new Miniflare(draftingOptions(undefined, undefined, ["DB"]));
  t.after(() => mf.dispose());
  const DB = await mf.getD1Database("DB");
  await DB.exec("CREATE TABLE replays(id TEXT PRIMARY KEY,data BLOB,size INTEGER,owner TEXT,created INTEGER,players TEXT,frames INTEGER,version TEXT,mode TEXT,custom INTEGER,map TEXT,map_key TEXT,thumb BLOB,troops TEXT,card_version INTEGER,render_after INTEGER)");
  const add = (id, mode, version, label, sides) => DB.prepare("INSERT INTO replays(id,data,size,owner,created,players,frames,version,mode,custom,map,map_key,card_version,render_after) VALUES(?,?,1,'o',1,'[]',30,?,?,0,'48','vanilla:48',7,5)")
    .bind(id, new TextEncoder().encode(JSON.stringify({ version, mode, map: "48", player_usernames: Array.from({ length: sides }, (_, i) => [`p${i}`]), 30: { type: "match_over", content: { result: 0 } } })), version, label).run();
  await add("hill2", "king_of_the_mountain", "1.5.4", "1v1", 2);
  await add("hill8", "king_of_the_mountain", "1.5.4", "8P", 8);
  await add("duel", "classic", "1.5.4", "1v1", 2);
  await add("older", "classic", "1.5.3", "1v1", 2);
  await DB.exec(migration("0015_king_of_the_hill"));
  const env = { DB };
  const rows = async () => Object.fromEntries((await DB.prepare("SELECT id, mode, card_version FROM replays").all()).results.map((row) => [row.id, [row.mode, row.card_version]]));
  assert.deepEqual((await rows()).older, ["1v1", 7], "other versions are not read again");
  // Reading the list describes them.
  const waiting = [];
  await list(env, { waitUntil: (work) => waiting.push(work) }, new URLSearchParams());
  await Promise.all(waiting);
  const expected = { hill2: ["KOTH 2P", 0], hill8: ["KOTH 8P", 0], duel: ["1v1", 7], older: ["1v1", 7] };
  assert.deepEqual(await rows(), expected);
  // Describing one again later leaves its new card.
  await DB.exec("UPDATE replays SET card_version = 9 WHERE id = 'hill2'");
  await describe(env, "hill2", (await DB.prepare("SELECT data FROM replays WHERE id = 'hill2'").first()).data);
  assert.deepEqual((await rows()).hill2, ["KOTH 2P", 9]);
  const found = await list(env, { waitUntil() {} }, new URLSearchParams({ modes: "KOTH 2P,KOTH 8P" }));
  assert.deepEqual(found.replays.map((r) => r.id).sort(), ["hill2", "hill8"]);
  assert.deepEqual(found.modes, { "1v1": 2, "KOTH 2P": 1, "KOTH 8P": 1 });
});
