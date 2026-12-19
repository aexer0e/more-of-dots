// Resolve the game’s numbered and path-based references against the published catalog.
export function officialMap(ref, maps) {
  if (ref == null || ref === "") return null;
  const name = String(ref).replaceAll("\\", "/").toLowerCase();
  const candidates = /^\d+$/.test(name)
    ? ["zolamare", "fahero", "eronion", "custom"].map((set) => `assets/${set}_maps/map${name}.png`).concat(`map${name}.png`)
    : [name, name.split("/").pop(), `assets/geo_maps/${name.replace(/\.png$/, "")}.png`];
  return candidates.find((candidate) => maps.has(candidate)) ?? null;
}
