// The sides of a match, in the game's order. Free-for-alls have up to ten.
// The desktop app, the site, the share worker and the build scripts all read this file.

export const MAX_SIDES = 10;

/** The game's colour names; artwork files are named after them (blue_tank_100.png). */
export const SIDE_NAMES = ["blue", "red", "purple", "orange", "green", "cyan", "pink", "yellow", "brown", "grey"];

export const SIDE_LABELS = ["Blue", "Red", "Purple", "Orange", "Green", "Cyan", "Pink", "Yellow", "Brown", "Grey"];

/** The game's own colour of each side. */
export const SIDE_RGB = [
  [0, 0, 255], [255, 0, 0], [156, 0, 187], [255, 140, 57], [34, 177, 76],
  [0, 162, 232], [244, 174, 201], [178, 178, 0], [185, 122, 87], [127, 127, 127],
];

const hex = ([r, g, b]) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;

/** SIDE_RGB as CSS hex colours. */
export const SIDE_HEX = SIDE_RGB.map(hex);

/** A palette whose first colours are tuned for one background: the game's colours fill the rest. */
export const sidePalette = (first) => [...first, ...SIDE_HEX.slice(first.length)];
