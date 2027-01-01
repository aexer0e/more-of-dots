import { MAX_SIDES, SIDE_LABELS, sidePalette } from '../../shared/sides.js';
import type { ToolId } from './types';

export let CANVAS_WIDTH = 960;
export let CANVAS_HEIGHT = 540;

export function setCanvasSize(width: number, height: number) {
  if (Number.isFinite(width) && width > 0) {
    CANVAS_WIDTH = Math.round(width);
  }
  if (Number.isFinite(height) && height > 0) {
    CANVAS_HEIGHT = Math.round(height);
  }
}
export const HIT_RADIUS = 12;
export const SPRITE_SIZE = 18;
export const CITY_SIZE = 26;
export const CAPITAL_SIZE = 30;
export const DEFAULT_BRUSH_SIZE = 10;
export const HISTORY_LIMIT = 40;
export const DEFAULT_TERRAIN_HEX = '#A1C246';

// Player slots map directly to colors in the game's fixed order (src/shared/sides.js).
// Slot 0 = Player 1, slot 1 = Player 2, and so on: 2 teams are blue and red, 3 add
// purple, and free-for-all maps go up to 10 teams.
export const TEAM_COLORS = ['blue', 'red', 'purple', 'orange', 'green', 'cyan', 'pink', 'yellow', 'brown', 'magenta'] as const;

export type TeamColor = (typeof TEAM_COLORS)[number];

export const TEAM_LABELS = Object.fromEntries(TEAM_COLORS.map((color, i) => [color, SIDE_LABELS[i]])) as Record<TeamColor, string>;

export const TEAM_ACCENTS = Object.fromEntries(TEAM_COLORS.map((color, i) =>
  [color, sidePalette(['#4b8dff', '#eb5a58', '#b881ff', '#ff9c47'])[i]])) as Record<TeamColor, string>;

// A team is just a dense player slot. The color is whatever sits at that slot.
export function teamColorForIndex(teamIndex: number): TeamColor {
  return TEAM_COLORS[teamIndex % TEAM_COLORS.length];
}

export const MAX_TEAMS = MAX_SIDES;
export const TEAM_COUNTS = Array.from({ length: MAX_TEAMS - 1 }, (_, i) => i + 2);

export const TERRAIN_COLORS = [
  { name: 'Plains', hex: '#A1C246' },
  { name: 'Forest', hex: '#388336' },
  { name: 'River', hex: '#279BFF' },
  { name: 'Snow', hex: '#E3F2F2' },
  { name: 'Mud', hex: '#784B23' },
  { name: 'Sand', hex: '#EEE3B0' },
  { name: 'Hill', hex: '#888A87' },
  { name: 'Mountain', hex: '#6D6B6F' },
] as const;

export const TERRAIN_PALETTE = TERRAIN_COLORS.map((entry) => entry.hex);

export interface ToolDefinition {
  id: ToolId;
  label: string;
  hint: string;
  group: 'terrain' | 'units' | 'objects';
  kind: 'terrain' | 'team' | 'plain' | 'erase' | 'select';
}

export const TOOLS: ToolDefinition[] = [
  { id: 'terrainBrush', label: 'Brush', hint: 'Paint terrain with drag input.', group: 'terrain', kind: 'terrain' },
  { id: 'terrainLine', label: 'Line', hint: 'Draw thick terrain strokes.', group: 'terrain', kind: 'terrain' },
  { id: 'terrainRect', label: 'Rect', hint: 'Block out areas fast.', group: 'terrain', kind: 'terrain' },
  { id: 'terrainFill', label: 'Fill', hint: 'Flood a contiguous terrain region.', group: 'terrain', kind: 'terrain' },
  { id: 'terrainShape', label: 'Shape', hint: 'Left-click anchors, then right-click to fill a curved shape.', group: 'terrain', kind: 'terrain' },
  { id: 'bridge', label: 'Bridge', hint: 'Click two points to span a bridge.', group: 'terrain', kind: 'plain' },
  { id: 'select', label: 'Select', hint: 'Drag to select units and cities. Shift adds. Ctrl drags only the box.', group: 'units', kind: 'select' },
  { id: 'infantry', label: 'Infantry', hint: 'Place infantry for the selected team.', group: 'units', kind: 'team' },
  { id: 'tank', label: 'Tank', hint: 'Brush over infantry to convert them into tanks.', group: 'units', kind: 'team' },
  { id: 'city', label: 'City', hint: 'Place a neutral city.', group: 'objects', kind: 'plain' },
  { id: 'capital', label: 'Capital', hint: 'Brush over cities to turn them into capitals.', group: 'objects', kind: 'plain' },
  { id: 'erase', label: 'Erase', hint: 'Remove the nearest placed object.', group: 'objects', kind: 'erase' },
];

export const TOOL_LOOKUP: Record<ToolId, ToolDefinition> = Object.fromEntries(
  TOOLS.map((tool) => [tool.id, tool]),
) as Record<ToolId, ToolDefinition>;
