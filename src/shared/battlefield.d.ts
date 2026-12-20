import type { MapData } from "../map-editor/lib/types";
interface BattlefieldPlan {
  w: number;
  h: number;
  fills: { color: string; polygons: number[][][] }[];
  fronts: number[][][];
  cities: number[][];
  bridges: number[][][];
  icons: { name: string; x: number; y: number; w: number; h: number }[];
  stroke: number;
  radius: number;
}
export function draftFills(contours: number[][][][], teams: (number | null)[], opacity?: number): BattlefieldPlan["fills"];
export function battlefieldPlan(
  map: MapData,
  width: number,
  mode: string | undefined,
  outputWidth: number,
  teams?: number[] | null,
): BattlefieldPlan | null;
export function paintFormation(
  canvas: HTMLCanvasElement,
  plan: BattlefieldPlan | null,
  base: string | ((name: string) => string),
): Promise<void>;
