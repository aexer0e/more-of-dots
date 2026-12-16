import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { pager } from "../src/site/pager.js";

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
