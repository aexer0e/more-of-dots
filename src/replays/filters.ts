import { MAX_SIDES } from "../shared/sides.js";

/** Free-for-all formats, by number of players: "3P" to "10P". */
export const FFA_TYPES = Array.from({ length: MAX_SIDES - 2 }, (_, i) => `${i + 3}P`);
/** King of the Hill formats, by number of sides: "KOTH 2P" to "KOTH 10P". The game saves
 * the mode as "king_of_the_mountain" and plays it with any number of sides. */
export const HILL_MODE = "king_of_the_mountain";
export const HILL_TYPES = Array.from({ length: MAX_SIDES - 1 }, (_, i) => `KOTH ${i + 2}P`);
// Match formats in the game's mode menu, in its order.
export const MATCH_TYPES = ["1v1", "2v2", ...FFA_TYPES, ...HILL_TYPES, "Blitz", "Experiment", "Avalanche"];
const GAME_MODES: Record<string, string> = { "1v1": "1v1", "2v2": "2v2", blitz: "Blitz", experiment: "Experiment", avalanche: "Avalanche" };
/** The match format: the replay's own mode or, for free-for-all lobbies and older
 * replays, its number of sides and players per side. Games on maps with more than two
 * colours can be saved as "1v1" or "2v2", so those modes count only with two sides.
 * A free-for-all is named by its number of sides ("v3" and "v4" are older saved modes).
 * share/src/replay.js does the same. */
export function matchType(mode: string | null | undefined, sides: number, teamSize: number): string {
  if (mode === HILL_MODE) return `KOTH ${Math.min(Math.max(sides, 2), MAX_SIDES)}P`;
  const twoSided = mode === "1v1" || mode === "2v2";
  if (mode && Object.hasOwn(GAME_MODES, mode) && !(twoSided && sides > 2)) return GAME_MODES[mode];
  const saved = /^v(\d+)$/.exec(mode ?? "");
  const count = sides > 2 ? sides : saved ? Number(saved[1]) : sides;
  if (count <= 2) return teamSize > 1 ? "2v2" : "1v1";
  return `${Math.min(count, MAX_SIDES)}P`;
}
/** The number of players in a format that is chosen by it: 8 for "8P" and "KOTH 8P". */
export const playersOf = (type: string) => Number(/(\d+)P$/.exec(type)?.[1]);
/** A format written out: "King of the Hill 8P" for "KOTH 8P", any other as it is. */
export const typeName = (type: string) => type.replace(/^KOTH /, "King of the Hill ");
/** Whether a filter selection lets a value through: nothing chosen, or every value
 * chosen, means no filter. The Mode and Map menus open with nothing checked. */
export const allows = <T>(selected: Set<T>, value: T) => selected.size === 0 || selected.has(value);
/** Whether a selection filters anything out of `total` values. */
export const narrows = (selected: Set<unknown>, total: number) => selected.size > 0 && selected.size < total;
/** A mode selection in a few words: "All", "1v1", "1v1, FFA 6P" or "3 modes". */
export function modeSummary(selected: Set<string>): string {
  if (!narrows(selected, MATCH_TYPES.length)) return "All";
  const labels = modeLabels(selected);
  return labels.length <= 2 ? labels.join(", ") : `${labels.length} modes`;
}
/** The Mode filter's groups: every format, with the free-for-alls as one entry and King
 * of the Hill as another, whose player counts are chosen apart. */
export const MODE_GROUPS: { label: string; types: string[] }[] = [
  { label: "1v1", types: ["1v1"] },
  { label: "2v2", types: ["2v2"] },
  { label: "FFA", types: FFA_TYPES },
  { label: "King of the Hill", types: HILL_TYPES },
  { label: "Blitz", types: ["Blitz"] },
  { label: "Experiment", types: ["Experiment"] },
  { label: "Avalanche", types: ["Avalanche"] },
];
/** The labels of a mode selection: player counts are folded into "FFA", "FFA 3P-4P" or "King of the Hill 6P". */
export function modeLabels(selected: Set<string>): string[] {
  return MODE_GROUPS.flatMap((group) => {
    const chosen = group.types.filter((type) => selected.has(type));
    if (!chosen.length) return [];
    if (chosen.length === group.types.length) return [group.label];
    const counts = chosen.map(playersOf);
    const contiguous = counts.every((n, i) => i === 0 || n === counts[i - 1] + 1);
    return [`${group.label} ${chosen.length === 1 ? `${counts[0]}P` : contiguous ? `${counts[0]}P-${counts[counts.length - 1]}P` : `${counts.join(", ")}P`}`];
  });
}
export type MapSource = "vanilla" | "custom" | "nations";
// Maps are the game's own (vanilla), player-made (custom), or cut from the Nations
// campaign's world map (nations), which are named by their cell on it ("Nations F15").
export type ReplayVariant = MapSource;
export const REPLAY_VARIANTS: { value: ReplayVariant; label: string }[] = [
  { value: "vanilla", label: "Vanilla" },
  { value: "custom", label: "Custom" },
  { value: "nations", label: "Nations" },
];
/** A map source's label: "Vanilla", "Custom" or "Nations". */
export const sourceLabel = (source: MapSource) => REPLAY_VARIANTS.find((variant) => variant.value === source)?.label ?? "Vanilla";
/** The map source of a replay the desktop app labels "Custom" or "Nations" (or neither). */
export const sourceOfEvent = (eventLabel: string | null | undefined): MapSource =>
  eventLabel === "Nations" ? "nations" : eventLabel === "Custom" ? "custom" : "vanilla";
// Maps known only by their picture have a "custom:<hash>" key, searchable by "#" and its start.
const hashed = (mapKey: string | null) => !!mapKey?.startsWith("custom:");
export type ReplayFilterRecord = {
  names: string[];
  normalizedNames: string[];
  matchType: string;
  durationSeconds: number;
  modified: number;
  // Each name's team (side): teammates are not opponents, and a team wins together.
  teams: number[];
  winnerTeam: number;
  isDraw: boolean;
  mapKey: string | null;
  mapLabel: string;
  mapSource: MapSource;
  variant: ReplayVariant;
  thumbnailKey?: string | null;
  thumbnailDataUrl?: string | null;
};
export type ReplayFilters = {
  query: string;
  enabledTypes: Set<string>;
  sources: Set<ReplayVariant>;
  durationRange: { min: number; max: number };
  mapKey: string | null;
  player: string | null;
};
type SuggestionBase = { name: string; replayCount: number; latestModified: number; rank: number };
export type PlayerSuggestion = SuggestionBase & {
  kind: "player"; key: string; winCount: number; lossCount: number; drawCount: number; opponents: string[];
};
export type MapSuggestion = SuggestionBase & {
  kind: "map"; key: string; source: MapSource; thumbnailKey?: string | null; thumbnailDataUrl?: string | null;
};
export type ReplaySuggestion = PlayerSuggestion | MapSuggestion;

export const normalize = (text: string) => text.trim().toLocaleLowerCase();

export function matchesReplay(record: ReplayFilterRecord, filters: ReplayFilters, omit?: "player" | "map") {
  return allows(filters.enabledTypes, record.matchType)
    && allows(filters.sources, record.variant)
    && record.durationSeconds >= filters.durationRange.min && record.durationSeconds <= filters.durationRange.max
    && (omit === "map" || !filters.mapKey || filters.mapKey === record.mapKey)
    && (omit === "player" || !filters.player || record.normalizedNames.includes(filters.player))
    && (omit !== undefined || !filters.query || record.normalizedNames.some(name => name.includes(filters.query))
      || normalize(record.mapLabel).includes(filters.query)
      || (hashed(record.mapKey) && !!record.mapKey?.slice(7).includes(filters.query.replace(/^#/, ""))));
}

function matchRank(name: string, query: string) {
  const value = normalize(name);
  const needle = query;
  if (!needle || value === needle) return 0;
  if (value.startsWith(needle)) return 1;
  if (value.split(/\s+/).some(part => part.startsWith(needle))) return 2;
  return value.includes(needle) ? 3 : Infinity;
}

// Each group ignores its own selected value, so the user can replace it while
// retaining the other filters. Counts always describe that prospective selection.
export function replaySuggestions(records: ReplayFilterRecord[], filters: ReplayFilters, limit = 8): ReplaySuggestion[] {
  const players = new Map<string, PlayerSuggestion & { opponentCounts: Map<string, number> }>();
  const maps = new Map<string, MapSuggestion>();
  for (const record of records) {
    if (matchesReplay(record, filters, "player")) {
      record.names.forEach((name, index) => {
        const key = record.normalizedNames[index];
        const rank = matchRank(name, filters.query);
        if (!Number.isFinite(rank)) return;
        const item = players.get(key) ?? { kind: "player", key, name, rank, replayCount: 0, latestModified: 0,
          winCount: 0, lossCount: 0, drawCount: 0, opponents: [], opponentCounts: new Map<string, number>() };
        item.replayCount++;
        const team = record.teams[index];
        item.winCount += Number(record.winnerTeam === team);
        item.lossCount += Number(record.winnerTeam >= 0 && record.winnerTeam !== team);
        item.drawCount += Number(record.isDraw);
        item.latestModified = Math.max(item.latestModified, record.modified);
        record.names.forEach((opponent, opponentIndex) => {
          if (record.teams[opponentIndex] !== team) item.opponentCounts.set(opponent, (item.opponentCounts.get(opponent) ?? 0) + 1);
        });
        players.set(key, item);
      });
    }
    if (record.mapKey && matchesReplay(record, filters, "map")) {
      const rank = Math.min(matchRank(record.mapLabel, filters.query), hashed(record.mapKey)
        ? matchRank(record.mapKey.slice(7), filters.query.replace(/^#/, "")) : Infinity);
      if (!Number.isFinite(rank)) continue;
      const item = maps.get(record.mapKey) ?? { kind: "map", key: record.mapKey, name: record.mapLabel, source: record.mapSource,
        rank, replayCount: 0, latestModified: 0, thumbnailKey: record.thumbnailKey, thumbnailDataUrl: record.thumbnailDataUrl };
      item.replayCount++;
      item.latestModified = Math.max(item.latestModified, record.modified);
      maps.set(record.mapKey, item);
    }
  }
  const sort = (a: SuggestionBase, b: SuggestionBase) => a.rank - b.rank || b.replayCount - a.replayCount
    || b.latestModified - a.latestModified || a.name.localeCompare(b.name);
  const playerItems = [...players.values()].sort(sort).slice(0, limit).map(({ opponentCounts, ...item }) => ({ ...item,
    opponents: [...opponentCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name) }));
  return [...playerItems, ...[...maps.values()].sort(sort).slice(0, limit)];
}

/** Names grouped by team, in order: `teamIndex` is the player's side. */
export function teamNames(players: { name: string; teamIndex?: number }[]): string[][] {
  const teams = new Map<number, string[]>();
  players.forEach((player, index) => {
    const team = player.teamIndex ?? index;
    teams.set(team, [...(teams.get(team) ?? []), player.name]);
  });
  return [...teams.values()];
}

/** "a vs b", "a & b vs c & d"; `within` and `between` change the separators. */
export function matchupTitle(players: { name: string; teamIndex?: number }[], between = " vs ", within = " & ") {
  return teamNames(players).map((team) => team.join(within)).join(between);
}

/** A card's mode badge: that mode alone, or every mode again when it is the only one. */
export function toggleMatchType(current: Set<string>, type: string) {
  return current.size === 1 && current.has(type) ? new Set<string>() : new Set([type]);
}
