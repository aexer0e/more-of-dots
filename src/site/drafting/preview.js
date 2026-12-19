import { draftTroops, historySamples } from '../../shared/draft-replay.js';
// Keep this local experiment off the hosted site. Each browser session keeps
// its selected dataset when navigating away from Drafting and back.
export const preview = import.meta.env?.VITE_DRAFT_PREVIEW === "1" && globalThis.location?.origin === "http://localhost:4187";
const query = new URLSearchParams(globalThis.location?.search);
export const mode = preview && query.has("test") ? "test" : preview && query.has("sample") ? "sample" : "";
export const group = !preview ? "live" : mode === "test" ? "tests" : mode === "sample" ? "samples" : "journal";
export const endpoint = preview ? "/draft-results/" + group : "/wod-replay-player/api/drafts";

// A ten-colour FFA stores no captain or draft metadata. Keep the original
// colour order and shuffle only the team assignments, seeded by replay ID.
export function assumedMatch(replay, map, label) {
  const sides = Array.from({length:10}, (_,i) => i);
  let seed = parseInt(replay.id.slice(0,8),16) ^ parseInt(replay.id.slice(8),16);
  for (let i=9; i>0; i--) {
    seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
    const j = Math.floor(seed / 4294967296 * (i+1));
    [sides[i],sides[j]] = [sides[j],sides[i]];
  }
  const players = replay.players.map((name,side) => ({
    name, side, team: Number(sides[side] >= 5), captain:false,
  }));
  // The shuffled positions give each sample two stable, illustrative captains.
  players[sides.indexOf(0)].captain = players[sides.indexOf(5)].captain = true;
  const totals = [0,0];
  let complete = true;
  for (const {team,side} of players) {
    const value = replay.troops?.[side]?.at(-1);
    if (!Number.isFinite(value)) complete = false;
    else totals[team] += value;
  }
  const winner = complete && totals[0] !== totals[1] ? Number(totals[1] > totals[0]) : seed >>> 31;
  return {id:"shared-"+replay.id, sharedId:replay.id, saved:replay.created, frames:replay.frames,
    map, label, players, winner, teamTroops:draftTroops(players, replay.troops, historySamples)};
}
