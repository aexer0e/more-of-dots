import { battlefieldPlan, paintFormation, replayLayout } from "../shared/battlefield.js";
import { drawMatch, matchFacts } from "../shared/preview-card.js";

export { CARD_VERSION } from "../shared/preview-card.js";

let fonts;
// The card's font is published beside the site (og/Inter-*.ttf).
const loadFonts = (base) =>
  (fonts ??= Promise.all(
    ["500", "700"].map(async (weight) => document.fonts.add(await new FontFace("Inter Card", `url(${base}og/Inter-${weight}.ttf)`, { weight }).load())),
  ));
const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
// Prefer the recorded layout, particularly Blitz's reduced starting armies.
export async function openingLayout(replay) {
  if (!replay) return null;
  const bytes = replay instanceof Blob ? new Uint8Array(await replay.arrayBuffer()) : replay;
  const raw = bytes[0] === 31 && bytes[1] === 139
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json()
    : JSON.parse(new TextDecoder().decode(bytes));
  let map = replayLayout(raw, {}, {});
  if (!map) {
    const [catalog, geo] = await Promise.all([import("../../engine/maps/deployments.json"), import("../../engine/maps/geo.json")]);
    map = replayLayout(raw, catalog.default, geo.default);
  }
  return { map, mode: raw.mode, ref: raw.map?.path ?? (typeof raw.map === "object" ? null : raw.map), version: raw.version };
}

export async function cardCanvas(details, base, strict = false) {
  const { picture, replay, opening, sprites, draft } = details;
  if (strict) await loadFonts(base);
  else await loadFonts(base).catch(() => {});
  const make = height => Object.assign(document.createElement("canvas"), { width: 1200, height });
  const canvas = make(630);
  const field = make(675);
  const ctx = field.getContext("2d");
  ctx.fillStyle = "#0e1110";
  ctx.fillRect(0, 0, 1200, 675);
  const layout = opening ?? await openingLayout(replay).catch(() => null);
  const surface = layout?.map?.map_surface;
  const src = surface ? "data:image/png;base64," + surface : picture;
  const map = src ? await loadImage(src).catch(() => null) : null;
  if (strict && !map) throw Error("Missing preview terrain");
  if (map) {
    ctx.drawImage(map, 0, 0, 1200, 675);
    if (layout?.map) {
      const teams = draft && draft.map(() => 0);
      if (draft) for (const player of draft) teams[player.side] = player.team;
      const plan = battlefieldPlan(layout.map, map.naturalWidth, layout.mode, 1200, teams);
      await paintFormation(field, plan, sprites ?? import.meta.env.BASE_URL);
    }
  }
  const facts = matchFacts({ ...details, version: details.version || layout?.version }, layout);
  drawMatch(canvas.getContext("2d"), field, facts);
  return canvas;
}

export async function drawCard(details, base) {
  const canvas = await cardCanvas(details, base);
  // The sharing service accepts JPEGs up to 512 KiB. Detailed terrain can
  // need a second pass, especially on large free-for-all maps.
  for (const quality of [0.87, 0.75, 0.58, 0.4]) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= 512 * 1024) return blob;
  }
  throw new Error("The card could not be drawn within the image upload limit.");
}
