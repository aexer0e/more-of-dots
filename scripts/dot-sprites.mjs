// Regenerate the shared PNG textures for the player, map editor and native video exporter.
import { writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { SIDE_HEX } from "../src/shared/sides.js";
import { DOT_INNER_RATIO, dotNames } from "../src/shared/unit-art.js";

for (const [side, name] of dotNames.entries()) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96">
    <circle cx="48" cy="48" r="48" fill="black"/>
    <circle cx="48" cy="48" r="${48 * DOT_INNER_RATIO}" fill="${SIDE_HEX[side]}"/>
  </svg>`;
  writeFileSync(new URL(`../public/player-assets/${name}.png`, import.meta.url), new Resvg(svg).render().asPng());
}
