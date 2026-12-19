// A player's name as a picture, as the desktop engine renders names with SDL_ttf:
// the name in its side's colour over eight black copies as an outline.
import { SIDE_HEX } from "../shared/sides.js";

/** The picture of a name: its text, its size and the canvas it is drawn on, with
 * `image` the canvas as base64 PNG. */
export function nameCanvas(text, side) {
  const canvas = document.createElement("canvas"),
    context = canvas.getContext("2d"),
    font = '60px "Arial Narrow", Arial, sans-serif';
  context.font = font;
  const metrics = context.measureText(text),
    ascent = Math.ceil(metrics.fontBoundingBoxAscent);
  canvas.width = Math.max(1, Math.ceil(metrics.width)) + 3;
  canvas.height = ascent + Math.ceil(metrics.fontBoundingBoxDescent) + 3;
  context.font = font;
  context.fillStyle = "#000";
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]])
    context.fillText(text, Math.trunc(1.5 + dx * 1.5), Math.trunc(1.5 + dy * 1.5) + ascent);
  context.fillStyle = SIDE_HEX[side] ?? "#c8c8c8";
  context.fillText(text, 1, 1 + ascent);
  return canvas;
}

/** A name label as the engine's static record gives one: text, size and PNG. */
export function nameLabel(text, side) {
  const canvas = nameCanvas(text, side);
  return { text, size: [canvas.width, canvas.height], image: canvas.toDataURL("image/png").split(",")[1] };
}
