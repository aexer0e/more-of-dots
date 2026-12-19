import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { draftingOptions, journals } from "./drafting-worker.mjs";
import { setTimeout as sleep } from "node:timers/promises";
import { Miniflare } from "miniflare";

test("Drafting rejects unconfigured and unauthorized writes across journals, then accepts a valid result", async () => {
  const secret = randomBytes(16).toString("hex");
  const origin = "http://localhost:4187";
  const mf = new Miniflare(draftingOptions());
  const game = { map:"vanilla:map1.png",label:"Test",winner:1,
    players:[0,1,2,3].map(side=>({side,name:"Player"+side,team:side%2,captain:side<2})) };
  const replay = JSON.stringify({map:"map1.png",end:300,player_names:game.players.map(p=>p.name)});
  async function request(group, code, method="POST", data=game, file=replay) {
    const form = new FormData();
    form.append("game",JSON.stringify(data));
    if (file !== null) form.append("replay",new Blob([file]),"test.rep");
    const headers = {Origin:origin, "CF-Connecting-IP":"127.0.0.1"};
    if (code) headers.Authorization = "Bearer "+code;
    const encoded = new Response(form);
    headers["Content-Type"] = encoded.headers.get("Content-Type");
    const response = await mf.dispatchFetch(origin+"/draft-results/"+group,{
      method,headers,body:method==="GET"?undefined:await encoded.arrayBuffer()
    });
    const body = await response.text();
    assert.ok(!body.includes(secret));
    return { status:response.status, retry:response.headers.get("Retry-After"), data:JSON.parse(body) };
  }
  try {
    assert.equal((await request("tests",secret)).status,503);
    await mf.setOptions(draftingOptions(secret));
    for (const group of journals) {
      const db = await mf.getD1Database(group);
      await db.exec("CREATE TABLE games (id INTEGER PRIMARY KEY,saved INTEGER,map TEXT,label TEXT,winner INTEGER,players TEXT)");
      assert.equal((await request(group)).status,401);
    }
    assert.equal((await request("tests",secret,"PUT")).status,405);
    assert.equal((await request("tests",secret,"POST",{})).status,400);
    for (const file of [null,"","invalid",JSON.stringify({map:"map1.png",end:0})]) {
      assert.equal((await request("tests",secret,"POST",game,file)).status,422);
    }
    const wrong = await request("tests",randomBytes(12).toString("hex"));
    assert.equal(wrong.status,403);
    assert.equal(wrong.retry,"3");
    for (const group of journals) {
      assert.equal((await request(group,secret)).status,429);
      assert.deepEqual((await request(group,null,"GET")).data,[]);
    }
    await sleep(3030);
    const valid = await request("tests",secret);
    assert.equal(valid.status,200);
    assert.equal(valid.data.length,1);
    assert.deepEqual(valid.data[0].players,game.players);
    // A mismatched draft cannot override the names, order or map in the file.
    const names = ["Delta","Bravo","Charlie","Alpha"];
    const surface = Buffer.from("test map").toString("base64");
    const actual = JSON.stringify({map:{map_surface:surface},end:42,
      player_usernames:names.map(username=>[{username}]),player_names:["wrong"]});
    const draft = {...game, map:"custom:"+"f".repeat(64),
      players:game.players.map(p=>({...p,name:"typo"})).reverse()};
    const result = await request("tests",secret,"POST",draft,actual);
    assert.equal(result.status,200);
    const [saved] = result.data;
    assert.deepEqual(saved.players,draft.players.map(p=>({...p,name:names[p.side]})));
    const digest = await crypto.subtle.digest("SHA-256",Buffer.from("test map"));
    assert.equal(saved.map,"custom:"+Buffer.from(digest).toString("hex"));
    assert.notEqual(saved.label,draft.label);
    const invalid = {...draft,players:draft.players.map(p=>({...p,side:p.side+1}))};
    assert.equal((await request("tests",secret,"POST",invalid,actual)).status,422);
    assert.equal((await request("tests",secret,"POST",draft,JSON.stringify({map:"map1.png",end:1,player_names:["","A","B","C"]}))).status,422);
    assert.equal((await request("tests",null,"GET")).data.length,2);
  } finally { await mf.dispose(); }
});

test("live route isolates journals and round-trips a multi-part replay", async () => {
  const {readFileSync} = await import("node:fs");
  const code = randomBytes(18).toString("hex");
  const mf = new Miniflare(draftingOptions(code,undefined,["DB"]));
  try {
    const db = await mf.getD1Database("DB");
    await db.exec(readFileSync(new URL("../migrations/0008_draft_games.sql",import.meta.url),"utf8"));
    await db.exec("INSERT INTO draft_games VALUES('old',1,'map','Old',1,'[]',1,1)");
    await db.exec("INSERT INTO draft_replay_parts VALUES('old',0,X'AB')");
    await db.exec(readFileSync(new URL("../migrations/0009_draft_draws.sql",import.meta.url),"utf8").replace(/^--.*$/gm,"").trim());
    await db.exec(readFileSync(new URL("../migrations/0012_draft_cards.sql",import.meta.url),"utf8").replace(/^--.*$/gm,"").trim());
    await db.exec(readFileSync(new URL("../migrations/0013_draft_troops.sql",import.meta.url),"utf8").replace(/^--.*$/gm,"").trim());
    await db.exec("CREATE TABLE replays(id TEXT PRIMARY KEY)");
    await db.exec(readFileSync(new URL("../migrations/0014_server_cards.sql",import.meta.url),"utf8").replace(/^--.*$/gm,"").trim());
    assert.equal(await db.prepare("SELECT winner FROM draft_games WHERE id='old'").first("winner"),1);
    assert.equal(await db.prepare("SELECT hex(data) AS data FROM draft_replay_parts WHERE game_id='old'").first("data"),"AB");
    await db.exec("DELETE FROM draft_replay_parts; DELETE FROM draft_games");
    const origin = "https://example.org";
    const url = origin + "/wod-replay-player/api/drafts";
    for (const path of [origin+"/draft-results/tests",url+"?sample=1",url+"/samples"])
      assert.equal((await mf.dispatchFetch(path)).status,404);
    const players = ["A","B","C","D"].map((name,side)=>({side,name,team:side%2,captain:side<2}));
    const raw = JSON.stringify({map:"map1.png",end:305,player_names:players.map(p=>p.name),extra:"x".repeat(1050000)});
    async function send(token, file, winner=0, roster=players) {
      const form = new FormData();
      form.append("game",JSON.stringify({map:"vanilla:map1.png",label:"Test",players:roster,winner}));
      if (file) form.append("replay",new Blob([roster === players ? raw : JSON.stringify({map:"map1.png",end:305,player_names:roster.map(p=>p.name)})]),"match.rep");
      if (winner === 0) form.append("cardTroops", JSON.stringify([[12, 10, 9, 23], [13, 11, 16, 7]]));
      if (winner === 0) form.append("troops", JSON.stringify([[12, 9, 23], [13, 16, 7]]));
      if (winner === 0) form.append("card",new Blob([Uint8Array.of(255,216,255,217)]),"preview.jpg");
      const body = new Response(form);
      const headers = {Origin:origin,"CF-Connecting-IP":"127.0.0.1","Content-Type":body.headers.get("Content-Type")};
      if (token) headers.Authorization = "Bearer "+token;
      return mf.dispatchFetch(url,{method:"POST",headers,body:await body.arrayBuffer()});
    }
    assert.equal((await send(null,true)).status,401);
    assert.equal((await send(code,false)).status,422);
    assert.deepEqual(await (await mf.dispatchFetch(url)).json(),[]);
    const saved = await send(code,true);
    assert.equal(saved.status,200);
    const [game] = await saved.json();
    assert.deepEqual(game.players,players);
    assert.equal(await db.prepare("SELECT hex(card) AS picture FROM draft_games WHERE id=?").bind(game.id).first("picture"),"FFD8FFD9");
    assert.equal(game.card,undefined);
    assert.equal(game.cardTroops,undefined);
    assert.equal(await db.prepare("SELECT card_troops FROM draft_games WHERE id=?").bind(game.id).first("card_troops"),"[[12,10,9,23],[13,11,16,7]]");
    assert.deepEqual(game.teamTroops,[[12, 9, 23], [13, 16, 7]]);
    assert.equal(await (await mf.dispatchFetch(url+"/"+game.id+".rep")).text(),raw);
    const ten = Array.from({length:10},(_,side)=>({name:"P"+side,side,team:side%2,captain:side<2}));
    assert.equal((await send(code,true,2)).status,400);
    assert.equal((await send(code,true,2,ten.map(p=>p.side===9?{...p,team:0}:p))).status,400);
    assert.equal((await send(code,true,3,ten)).status,400);
    const drawn = await send(code,true,2,ten);
    assert.equal(drawn.status,200);
    const matches = await drawn.json();
    assert.deepEqual(matches.map(g=>g.winner),[2,0]);
    assert.deepEqual(matches[0].players,ten);
    assert.equal(matches[0].teamTroops,undefined);
    assert.equal((await mf.dispatchFetch(url+"/"+matches[0].id+".rep")).status,200);
  } finally { await mf.dispose(); }
});
