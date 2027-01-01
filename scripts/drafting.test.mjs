import test from "node:test";
import assert from "node:assert/strict";
import { draftTroops, historySamples, validTeamTroops } from "../src/shared/draft-replay.js";
import { SIDE_RGB } from "../src/shared/sides.js";
import { lobbyRows } from "../src/site/drafting/lobby.js";
import { standings, draftMode, canRecord, territoryCentres, placeMapLabels } from "../src/site/drafting/stats.js";

test("lobby uses dot colour, keeps only the first magenta and ignores a stray dot", () => {
  const width = 320, height = 240;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  function dot(x, y, side) {
    for (let u=-15; u<=15; u++) for (let v=-15; v<=15; v++) {
      if (u*u+v*v <= 225) data.set(SIDE_RGB[side], ((y+v)*width+x+u)*4);
    }
  }
  dot(215, 26, 1);
  [7, 0, 3, 9, 9].forEach((side,i) => dot(15, 21+i*38, side));
  const rows = lobbyRows({width,height,data});
  assert.deepEqual(rows.map(row => row.side), [7,0,3,9]);
  assert.equal(rows.at(-1).y,135);
});

test("wins apply to every winning colour, only on the map and in games it played", () => {
  const player = (name, side, team, captain = false) => ({ name, side, team, captain });
  const { people, maps } = standings([
    { map:"a", winner:1, players:[player("A",0,1,true),player("B",4,1),player("C",5,0,true)] },
    { map:"a", winner:0, players:[player("a",5,1,true),player("C",0,0,true)] },
    { map:"b", winner:0, players:[player("B",4,1,true),player("A",5,0,true)] },
  ]);
  assert.deepEqual(people[0], {name:"A",games:3,wins:2,led:3,wonAsCaptain:2});
  assert.deepEqual(people[1], {name:"B",games:2,wins:1,led:1,wonAsCaptain:0});
  assert.equal(maps.get("a").games,2);
  assert.deepEqual(maps.get("a").colours.get(4), {games:1,wins:1});
  assert.deepEqual(maps.get("a").colours.get(0), {games:2,wins:2});
  assert.deepEqual(maps.get("b").colours.get(4), {games:1,wins:0});
  assert.equal(maps.get("b").colours.has(0),false);
});

import { statsOf, teamTotals } from "../src/player/stats-graph.js";
import { replayLayers, drawTerritoryLabels } from "../src/player/overlays.js";

test("draft replays add shading and put stats on 5 without changing the ordinary rail", () => {
  const keys = draft => replayLayers(draft).map(({ key, name }) => key + ":" + name);
  const ordinary = keys(false);
  assert.deepEqual(ordinary.slice(4, 6), ["5:icons", "6:stats"]);
  assert.equal(ordinary.length, 9);
  assert.deepEqual(keys(true), [
    ...ordinary.slice(0, 4), "5:stats", "6:icons", ...ordinary.slice(6), "0:draftShading",
  ]);
  assert.deepEqual(keys(false), ordinary);
});

test("territory stats work without names and skip eliminated players", () => {
  const state = {
    dots: [{health:1,color:0}, {health:0,color:1}],
    core: {
      centres: [[300,400],[900,500]], strength: [3440,0], troop_casualties: [62,100],
      economy: {fields:{zrtyz:[448,0],zasdxz:[[7],[0]]}},
    },
  };
  const lines = [];
  const renderer = {text: (name, value) => lines.push([name, value])};
  drawTerritoryLabels(renderer, state, [1920,1080], {stats:false});
  assert.deepEqual(lines, []);
  drawTerritoryLabels(renderer, state, [1920,1080], {stats:true});
  assert.deepEqual(lines, [["0troops","344k"], ["0funds","448 (+7)"], ["0casualties","6.20k"]]);
});

test("4v4 and 5v5 replay graphs combine active colours without changing ordinary samples", () => {
  const state = {
    frame: 100,
    dots: [{health:1,color:3},{health:0,color:2},{health:1,color:7}],
    core: {
      strength: [1,2,3,4,5,6,7,8,9,10],
      troop_casualties: Array(10).fill(3),
      economy: {fields:{zrtyz:Array(10).fill(5),zasdxz:Array(10).fill([-1])}},
    },
  };
  const sample = statsOf(state);
  const teams = [0,1,0,1,0,1,0,1,null,null];
  assert.deepEqual(teamTotals(sample,teams), { tick:100, troops:[16,20],cas:[12,12],funds:[20,20],income:[-4,-4],units:[0,2] });
  teams[8] = 1;
  teams[9] = 0;
  assert.deepEqual(teamTotals(sample,teams).troops,[26,29]);
  assert.deepEqual(sample.troops,state.core.strength);
});

import { assumedMatch } from "../src/site/drafting/preview.js";

test("ten-player previews keep colour order, split evenly and assign stable demo captains and winners", () => {
  const replay = {id:"abcdef0198765432", players:Array.from({length:10},(_,i)=>"User"+i), created:123};
  const game = assumedMatch(replay,"map","Map");
  assert.deepEqual(assumedMatch(replay,"map","Map"),game);
  assert.deepEqual(game.players.map(p=>p.name), replay.players);
  assert.equal(game.players.filter(p=>p.team===0).length,5);
  for (const team of [0,1]) assert.equal(game.players.filter(p=>p.captain && p.team===team).length,1);
  assert.ok([0,1].includes(game.winner));
  replay.troops = game.players.map(p=>[100,p.team===1 ? 2 : 1]);
  const estimate = assumedMatch(replay,"map","Map");
  assert.equal(estimate.winner,1);
  const {people,maps} = standings([game,estimate]);
  assert.equal(people[0].games,2);
  assert.equal(people.filter(p=>p.led===2).length,2);
  assert.equal(maps.get("map").games,2);
  assert.equal(maps.get("map").colours.get(0).games,2);
  assert.equal(maps.get("map").colours.get(0).wins,game.players[0].team + Number(game.players[0].team === game.winner));
});

test("draft modes use assigned sides, including uneven teams", () => {
  const players = (a, b) => Array.from({ length: a + b }, (_, i) => ({ team: Number(i >= a) }));
  for (const n of [2, 3, 4, 5]) assert.equal(draftMode(players(n, n)), `${n}v${n}`);
  assert.equal(draftMode(players(3, 5)), "3v5");
});

test("recording needs both teams and every active colour named and assigned", () => {
  const draft = { names: ["A", "", "B", "C"], sides: [0, null, 1, 1] };
  const active = [0, 2, 3];
  assert.equal(canRecord(draft, active), true);
  assert.equal(canRecord(draft, [0, 1, 2, 3]), false);
  draft.names[2] = "   ";
  assert.equal(canRecord(draft, active), false);
  draft.names[2] = "B";
  draft.sides[2] = null;
  assert.equal(canRecord(draft, active), false);
  draft.sides.fill(0);
  assert.equal(canRecord(draft, active), false);
  assert.equal(canRecord(draft, []), false);
});

test("a draw has no effect on player, captain, map or colour records", () => {
  const players = Array.from({length:10},(_,side)=>({name:"P"+side,side,team:side%2,captain:side<2}));
  const game = {map:"a",winner:0,players};
  const draw = {...game,winner:2};
  assert.deepEqual(standings([draw]),standings([]));
  assert.deepEqual(standings([draw,game,{...draw,map:"b"}]),standings([game]));
});

test("overall win rate outranks win totals and excludes unknown results", () => {
  const game = (name, winner) => ({ map:"a", winner, players:[{ name, side:0, team:0 }] });
  const { people } = standings([
    game("A", 0), game("A", 0), game("A", 1),
    game("B", 0), game("B", null), game("C", null), game("D", 1),
  ]);
  assert.deepEqual(people.map(p => p.name), ["B", "A", "D", "C"]);
});

test("the minimum number of games hides players but not map statistics", () => {
  const game = names => ({ map:"a", winner:0, players:names.map(name => ({ name, side:0, team:0 })) });
  const games = [game(["A","B"]), game(["A","B"]), game(["A"])];
  const shown = least => standings(games, "games", false, least).people.map(p => p.name);
  assert.deepEqual([0,2,3,4].map(shown), [["A","B"],["A","B"],["A"],[]]);
  assert.deepEqual(standings(games, "games", false, 4).maps, standings(games).maps);
});

test("all player sorts use overall totals and keep the captain record with each name", () => {
  const games = [];
  for (const [name, count, wins] of [["Ada", 10, 3], ["Zed", 7, 4], ["Kit", 2, 2]]) {
    for (let i=0; i<count; i++) games.push({map:"m", winner:Number(i>=wins),
      players:[{ name, team:0, side:0, captain:name==="Ada" && i===0 }]});
  }
  for (const [key, expected] of Object.entries({
    name:["Ada","Kit","Zed"], games:["Kit","Zed","Ada"], wins:["Kit","Ada","Zed"], rate:["Ada","Zed","Kit"],
  })) {
    for (const ascending of [true,false]) {
      const {people} = standings(games,key,ascending);
      assert.deepEqual(people.map(p=>p.name),ascending ? expected : [...expected].reverse());
      assert.equal(people.find(p=>p.name==="Ada").wonAsCaptain,1);
    }
  }
});

test("map centroids weight every owned cell equally and keep centres outside disconnected territory", () => {
  const grid = Uint8Array.of(0,0,0, 255,1,1, 0,0,0, 1,1,255);
  // The two equal strips of colour 0 have their geometric centre in colour 1.
  assert.deepEqual(territoryCentres({width:4,height:3,grid},3), [[15,15],[25,15],null]);
  grid[0] = 255;
  assert.deepEqual(territoryCentres({width:4,height:3,grid},3)[0], [17,17]);
});

test("map labels keep the exact centre where possible and clear edges and neighbours", () => {
  const tag = (x,y) => ({x,y,w:60,h:20});
  const tags = [tag(75.25,50),tag(220,90),tag(2,3)];
  const boxes = placeMapLabels(tags,300,160);
  assert.equal(boxes.length,3);
  assert.deepEqual(boxes.map(b=>[b.left,b.top]),[[45.25,40],[190,80],[3,3]]);
  const overlap = placeMapLabels([tag(100,60),tag(100,60)],300,160);
  assert.equal(overlap.length,2);
  assert.equal(Math.abs(overlap[0].top-overlap[1].top),24);
});

test("draft history samples both teams at the same times from start to finish", () => {
  const players = [{side:2,team:0}, {side:0,team:1}, {side:1,team:0}];
  const strength = [1,2,3].map(n => Array.from({length:1215}, (_, i) => n * (i + 1)));
  const lines = draftTroops(players, strength, historySamples);
  assert.ok(validTeamTroops(lines));
  assert.equal(lines[0].length, 180);
  assert.deepEqual(lines.map(row => [row[0], row.at(-1)]), [[5,6075], [1,1215]]);
  assert.deepEqual(lines[0], lines[1].map(n => n * 5));
  assert.equal(draftTroops(players, strength)[0].length, 1215);
  assert.equal(draftTroops(players, strength.slice(1)), null);
  assert.equal(draftTroops(players.slice(0,1), strength), null);
  assert.equal(validTeamTroops(strength.slice(0,2)), false);
  assert.equal(validTeamTroops([[2,3],[2,-1]]), false);
});
