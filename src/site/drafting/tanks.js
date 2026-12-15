import { SIDE_NAMES } from "../../shared/sides.js";
import { startingSprite, unitDiameter } from "../../shared/unit-art.js";

// Drafting shows the starting deployment. Use the full-health tank artwork
// in every colour, including the six outside Play's regular sprite set.
export const tankNames = SIDE_NAMES.map((colour) => `${colour}_tank_100`);
const replacements = new Map(tankNames.map((name, side) => [startingSprite(SIDE_NAMES.length, side, "tank"), name]));
const diameter = unitDiameter("tank", false);

export function draftImage(draw) {
  const name = replacements.get(draw.name);
  return name ? { ...draw, name, size: [diameter, diameter] } : draw;
}

const images = new Map();
export function tankImage(name) {
  if (!images.has(name)) {
    const image = new Image();
    image.src = new URL(`player-assets/${name}.png`, new URL(import.meta.env.BASE_URL, document.baseURI)).href;
    const ready = image.decode().then(() => image);
    images.set(name, ready);
    ready.catch(() => images.delete(name));
  }
  return images.get(name);
}
