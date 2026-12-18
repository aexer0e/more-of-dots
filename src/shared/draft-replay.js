export const maxReplayBytes = 32 << 20;
export const DRAW = 2;
export function allowsDraw(players) {
  return players.length === 10 && [0,1].every(team => players.filter(p => p.team === team).length === 5);
}

// The replay array is indexed by starting colour. Never join on editable
// names, even when two draft names happen to be transposed.
export function replayNames(names) {
  const clean = names.map(name => typeof name === "string" ? name.trim() : "");
  if (clean.length < 2 || clean.length > 10 ||
      clean.some(name => !name || name.length > 128) ||
      new Set(clean.map(name => name.toLowerCase())).size !== clean.length) return null;
  return clean;
}
