import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { pager } from "../src/site/pager.js";
import { standings } from "../src/site/drafting/stats.js";

test("verified RGB and RGBA encodings share searches and results, not replay IDs", async t => {
  const rgb = "custom:d4840cd42ec531a31b77939e4f10f9b6b474bf03e68f03e376ec72c7222dee7c";
  const rgba = "custom:db68f0f57b3439b72d2858833ae1437693b1150e4ebcdf2b7daced3b1b469151";
  const other = rgba.slice(0,-1) + "0";
  t.mock.method(globalThis,"setInterval",()=>{});
  t.mock.method(globalThis,"fetch",async () => Response.json({version:"1",codes:{[rgb.slice(7)]:"6451"}}));
  const m = await import("../src/shared/map-codes.js?aliases");
  await m.initMapCodes();
  assert.equal(m.mapCodeLabel(rgba,"unknown"),"6451");
  assert.deepEqual(m.codeKeys("6451"),[rgb,rgba]);
  assert.deepEqual(m.mapVariants(rgba),[rgb,rgba]);
  assert.equal(m.mapGroup(other),other);
  assert.equal(m.mapGroup(rgba.slice(0,17)),rgba.slice(0,17));
  const games = [rgba,rgb,other].map((map,id)=>({
    id, map:m.mapGroup(map), winner:id%2, players:[{side:2,name:"Player",team:0}],
  }));
  const { maps, people } = standings(games);
  assert.equal(maps.size,2);
  assert.deepEqual(maps.get(rgb).colours.get(2),{games:2,wins:1});
  assert.equal(people[0].games,3);
});

test("leaderboard shares replay paging and hides controls through 20 players", () => {
  for (const n of [0,1,20]) assert.equal(pager({page:0},n,20,"Players"),"");
  const last = pager({page:2},41,20,"Players");
  assert.match(last,/Showing 41 to 41 of 41/);
  assert.equal(last.match(/page-number/g).length,3);
  assert.match(last,/disabled>Next/);
});

test("full keys, hourly conditional refresh, offline cache and immediate imports", async t => {
  const map_surface = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=";
  const hash = createHash("sha256").update(Buffer.from(map_surface,"base64")).digest("hex");
  let cached, tick, requests = 0;
  const storage = {getItem:()=>cached,setItem:(_,value)=>{cached=value;}};
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:storage});
  t.mock.method(globalThis,"setInterval",(fn,delay)=>{assert.equal(delay,3600000);tick=fn;});
  t.mock.method(globalThis,"fetch",async (_,options)=>{
    requests++;
    if (requests === 1) return Response.json({version:"1",codes:{[hash]:"0032"}},{headers:{ETag:'"v1"'}});
    assert.equal(options.headers["If-None-Match"],'"v1"');
    if (requests === 2) return new Response(null,{status:304});
    throw Error("offline");
  });
  const m = await import("../src/shared/map-codes.js");
  await Promise.all([m.initMapCodes(),m.initMapCodes()]);
  assert.equal(requests,1);
  assert.equal(m.mapCodeLabel("custom:"+hash,"unknown"),"0032");
  for (const key of ["custom:"+hash.slice(0,10),"nations:F2","vanilla:map1.png"]) assert.equal(m.mapCodeLabel(key,"unchanged"),"unchanged");
  assert.deepEqual(m.codeKeys("0032"),["custom:"+hash]);
  await tick();
  assert.equal(requests,2);
  await m.rememberMapCode({code:"0400",mapHash:"0".repeat(64),map:{map_surface}});
  assert.equal(m.mapCodeLabel("custom:"+hash,""),"0032");
  await m.rememberMapCode({code:"0777",mapHash:hash,map:{map_surface}});
  const offline = await import("../src/shared/map-codes.js?offline");
  await offline.initMapCodes();
  assert.equal(offline.mapCodeLabel("custom:"+hash,""),"0777");
});
