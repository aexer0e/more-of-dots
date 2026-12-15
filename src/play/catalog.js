// The game's official maps for a new match: the Fahero, Zolamare and free-for-all maps of the
// engine's deployment catalog (engine/maps/deployments.json), each with its classic
// layout. A match on one starts from a replay that records that layout and nothing
// else; the engine fetches the map's picture from the site's maps folder.

// The game keeps its free-for-all maps for five to ten players (300 to 800) in custom_maps.
const SETS = { fahero_maps: "Fahero", zolamare_maps: "Zolamare", custom_maps: "FFA" };
// Three and four colours are the game's "v3" and "v4"; larger free-for-alls are "ffa".
const modeForSides = (sides) => (sides <= 2 ? "1v1" : sides <= 4 ? `v${sides}` : "ffa");

let catalog = null;

/** Every official map with a classic layout, Fahero first, each in number order:
 * `{ id, name, path, sides, set, number, layout }`. */
export async function officialMaps() {
  catalog ??= import("../../engine/maps/deployments.json").then(({ default: deployments }) => {
    const maps = [];
    for (const [id, modes] of Object.entries(deployments)) {
      const layout = modes.classic,
        [, folder, file] = String(layout?.path ?? "").toLowerCase().split("/");
      if (!layout || !SETS[folder]) continue;
      const number = Number(file.match(/\d+/)?.[0]);
      // The site keeps the game's maps under lower-case paths, as the engine asks for them.
      maps.push({ id, name: `${SETS[folder]} ${number}`, path: layout.path.toLowerCase(), sides: layout.infantry.length, set: folder, number, layout });
    }
    const order = Object.keys(SETS);
    return maps.sort((a, b) => order.indexOf(a.set) - order.indexOf(b.set) || a.number - b.number);
  });
  return catalog;
}

/** The replay a match on an official map starts from, as plain JSON bytes. */
export function mapReplay(map) {
  const { path, infantry, tanks, cities, capitals, bridges } = map.layout;
  const root = {
    version: "1.5.1",
    mode: modeForSides(map.sides),
    map: { path, infantry, tanks, cities, capitals, bridges: bridges ?? [] },
    end: 0,
    // Played now, so by the game's current rules (see the engine's `Replay::recorded`).
    recorded: Math.floor(Date.now() / 1000),
  };
  return new TextEncoder().encode(JSON.stringify(root));
}

/** The default map of a new room: Fahero 1 (Fahero 0 is an empty field). */
export async function defaultMap() {
  const list = await officialMaps();
  return list.find((map) => map.sides === 2 && map.number >= 1) ?? list[0];
}
