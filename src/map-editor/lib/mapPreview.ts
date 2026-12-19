// A small drawing of a map for cards: its terrain, bridges, cities, capitals and
// starting units, with the replay player's sprites. Positions are the game's, so
// a 960 x 540 terrain covers 1600 x 900 (engine/replay-sim/src/replay.rs).
import { battlefieldPlan, paintFormation } from '../../shared/battlefield.js';
import type { MapData } from './types';

export interface MapPreview {
  data: MapData;
  width: number;
  height: number;
  /** The match mode the replay was played in; experiment shows shock units. */
  mode?: string;
}

function terrain(base64: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The map image could not be read.'));
    image.src = `data:image/png;base64,${base64}`;
  });
}

export async function drawMapPreview(canvas: HTMLCanvasElement, preview: MapPreview, base: string) {
  const { data, width } = preview;
  const context = canvas.getContext('2d');
  if (!context) return;
  const image = await terrain(data.map_surface);
  context.imageSmoothingEnabled = false;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  await paintFormation(canvas, battlefieldPlan(data, width, preview.mode, canvas.width), base);
}
