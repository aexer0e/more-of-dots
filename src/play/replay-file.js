import { hasEvents } from "../shared/replay-events.js";

// Saves a match continued from a replay as a replay of its own: the original's
// commands up to the frame the match started from, then the commands the players
// gave, in the game's replay format. The replay player shows it like any other.

// When the game wrote a replay, in Unix seconds: the MTIME of its gzip header, or
// none. The engine reads it (as `recorded`) for rules the game changed without
// changing the replay's version.
function gzipTime(bytes) {
  if (bytes.length < 10 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return undefined;
  const time = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
  return time || undefined;
}

async function text(bytes) {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

/** Preserve the game's rule choice when setup or a continued match rewrites
 * the file. Only 1.5.1 used the same version across the supply rule change. */
export async function replayRoot(replay) {
  const root = JSON.parse(await text(replay));
  if (root.version === "1.5.1" && !(Number.isFinite(root.recorded) && root.recorded > 0))
    root.recorded = gzipTime(replay);
  return root;
}

/** A turn's orders and production as the content of a 1.5.3 update event. The game's
 * messages are numbered phrases there, so typed chat is not kept. */
function eventContent(commands) {
  const orders = [],
    production = [];
  for (const command of commands) {
    for (const [index, path] of command.orders || []) orders.push({ index: Number(index), path });
    for (const { zone, ...rest } of command.production || [])
      production.push({ color: command.side, ...rest, ...(zone && { production_zone: zone }) });
  }
  return { ...(orders.length && { orders }), ...(production.length && { production }) };
}

/** The match as .rep bytes (gzip JSON, as the game writes them). */
export async function matchReplay({ replay, startFrame, log, end, result, names }) {
  const root = await replayRoot(replay);
  // The file keeps the format of the replay it continues.
  const events = hasEvents(root);
  for (const key of Object.keys(root)) if (/^\d+$/.test(key) && Number(key) >= startFrame) delete root[key];
  for (const { tick, commands } of log) {
    if (events) {
      const content = eventContent(commands);
      if (Object.keys(content).length) root[String(tick)] = { type: "update", content };
      continue;
    }
    const entry = {};
    let productions = 0;
    for (const command of commands) {
      for (const [id, points] of command.orders || []) entry[String(id)] = points;
      for (const production of command.production || []) entry[`production${productions++}`] = { color: command.side, ...production };
      if (command.message) entry[`message${command.side}`] = command.message;
    }
    if (Object.keys(entry).length) root[String(tick)] = entry;
  }
  if (events) root[String(end)] = { type: "match_over", content: { ...root[String(end)]?.content, result: result ?? null } };
  else {
    root.end = end;
    root.result = result;
  }
  if (names?.some((team) => team.length)) root.player_usernames = names;
  const json = new Blob([JSON.stringify(root)]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(json).arrayBuffer());
}
