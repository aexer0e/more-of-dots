// Regenerate the shared PNG textures for the player, map editor and native video exporter.
import { writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { SIDE_NAMES } from "../src/shared/sides.js";
import { dotCircles, startingSprite } from "../src/shared/unit-art.js";

for (const side of SIDE_NAMES.keys()) {
  for (const type of ["infantry", "tank"]) {
    const name = startingSprite(SIDE_NAMES.length, side, type);
    const circles = dotCircles(side, type === "tank")
      .map(([ratio, fill]) => `<circle cx="48" cy="48" r="${48 * ratio}" fill="${fill}"/>`).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96">${circles}</svg>`;
    writeFileSync(new URL(`../public/player-assets/${name}.png`, import.meta.url), new Resvg(svg).render().asPng());
  }
}
