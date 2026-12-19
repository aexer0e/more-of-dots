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

// Strength is indexed by starting colour, independent of roster order.
// Never treat a missing side as an army of zero.
export function draftTroops(players, strength, limit = Infinity) {
  const length = strength?.[0]?.length;
  if (!length || length < 2 || ![0, 1].every(team => players.some(p => p.team === team))) return null;
  if (!players.every(p => strength[p.side]?.length === length)) return null;
  const count = Math.min(length, limit);
  return [0, 1].map(team => {
    const members = players.filter(p => p.team === team);
    return Array.from({length: count}, (_, i) => {
      // Sample the same instants for both teams and include both endpoints.
      const at = count === length ? i : Math.round(i * (length - 1) / (count - 1));
      return members.reduce((sum, p) => sum + strength[p.side][at], 0);
    });
  });
}

export const historySamples = 180;

export const cardSamples = 14400;

export function validTeamTroops(lines, limit = historySamples) {
  return Array.isArray(lines) && lines.length === 2 &&
    lines.every(row => Array.isArray(row) && row.length >= 2 && row.length <= limit &&
      row.length === lines[0].length && row.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 10000000));
}
