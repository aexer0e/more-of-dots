import { SIDE_NAMES } from "../../shared/sides.js";
import { startingSprite } from "../../shared/unit-art.js";

// The map picker uses the same full-health tanks as Play and the editor.
export const tankNames = SIDE_NAMES.map((_, side) => startingSprite(SIDE_NAMES.length, side, "tank"));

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
