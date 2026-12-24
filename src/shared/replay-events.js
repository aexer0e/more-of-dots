// Since War of Dots 1.5.3 a replay stores each frame as an event,
// `{"type": "update" | "match_over", "content": {...}}`, and ends with a match_over
// event in place of the earlier `end` and `result` fields.
// engine/replay-sim/src/replay.rs reads the same format.

const isFrame = (key) => /^\d+$/.test(key);
const isEvent = (entry) => typeof entry?.type === "string" && typeof entry.content === "object" && entry.content !== null;

/** Whether replays of this game version record their frames as events. */
export function recordsEvents(version) {
  const parts = String(version ?? "").split(".").map(Number);
  if (parts.length < 2 || parts.some((part) => !Number.isInteger(part))) return false;
  const [major, minor, patch = 0] = parts;
  return major !== 1 ? major > 1 : minor !== 5 ? minor > 5 : patch >= 3;
}

/** Whether a parsed replay stores its frames as events. */
export const hasEvents = (root) => Object.keys(root).some((key) => isFrame(key) && isEvent(root[key]));

/** The recorded end of a parsed replay: `{ end, result }`, each undefined when it has none. */
export function replayEnd(root) {
  if (root.end !== undefined) return { end: root.end, result: root.result };
  const frames = Object.keys(root).filter((key) => isFrame(key) && root[key]?.type === "match_over" && isEvent(root[key])).map(Number);
  if (!frames.length) return { end: undefined, result: root.result };
  const end = Math.max(...frames);
  return { end, result: root.result ?? root[end].content.result };
}

/** The length of a parsed replay in frames: its recorded end, or the last frame of one
 * recorded as events whose match has no end. */
export function replayFrames(root) {
  const { end } = replayEnd(root);
  if (end !== undefined) return Number(end) || 0;
  return hasEvents(root) ? Object.keys(root).filter(isFrame).reduce((last, key) => Math.max(last, Number(key)), 0) : 0;
}

/** Whether a kept replay's details were read before the site knew this format. */
export const needsEventRefresh = (record) => recordsEvents(record.version) && !record.eventsChecked;
