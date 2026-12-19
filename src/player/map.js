// The map picture at the battlefield's size, with the cities drawn in. A battlefield
// wider than MAX_WIDTH (the site's big maps) gets a smaller picture, which the
// renderers stretch over it: a canvas of the full 9600x5400 would take 200 MB.
const MAX_WIDTH = 4800;

export function prepareMap(source, size, cities, alreadyRendered) {
  const scale = Math.min(1, MAX_WIDTH / size[0]),
    [width, height] = size.map((side) => Math.round(side * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = false;
  context.drawImage(source, 0, 0, width, height);
  if (!alreadyRendered) {
    context.scale(scale, scale);
    for (const city of cities) drawCity(context, city);
  }
  return canvas;
}

// A city's patch of ground, the game's radius-nine circle.
const HALF = [2, 4, 6, 7, 7, 8, 8, 9, 9, 9, 9, 8, 8, 7, 7, 6, 4, 2];
export function drawCity(context, [x, y]) {
  context.fillStyle = "#ffff00";
  for (let row = 0; row < 18; row++) context.fillRect(Math.trunc(x) - HALF[row], Math.trunc(y) + row - 9, HALF[row] * 2, 1);
}

/** The map picture with some cities moved (`moves`, [from, to] each): the ground
 * under each city's old patch comes back from `raw`, the map picture without cities,
 * and the patch is drawn where the city now stands. */
export function moveCities(picture, raw, size, moves) {
  const canvas = new OffscreenCanvas(picture.width, picture.height),
    context = canvas.getContext("2d"),
    scale = picture.width / size[0],
    rawScale = raw.width / size[0];
  context.imageSmoothingEnabled = false;
  context.drawImage(picture, 0, 0);
  context.scale(scale, scale);
  for (const [[x, y]] of moves) {
    const [left, top] = [Math.trunc(x) - 10, Math.trunc(y) - 10];
    context.drawImage(raw, left * rawScale, top * rawScale, 20 * rawScale, 20 * rawScale, left, top, 20, 20);
  }
  for (const [, to] of moves) drawCity(context, to);
  return canvas;
}
