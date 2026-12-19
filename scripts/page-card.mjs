import { createCanvas, loadImage } from '@napi-rs/canvas';
import { painter } from '../src/shared/preview-card.js';
import { battlefieldPicture, formation } from './battlefield-picture.mjs';
import { terrainFor } from './render-match.mjs';
import geo from '../engine/maps/geo.json' with { type: 'json' };

// Each page has a fixed illustrative map, framed around an active city or front.
const art = {
  board: ['mediterranean', '4v4 or 5v5', 'Drafting board', 'Choose captains and pick teams', '#ffb938', 1.5],
  leaderboard: ['korea', 'Top 100', 'Leaderboard', 'Ranked by Elo and World victories', '#ffd24a', 1.8],
  home: ['baltic_sea', 'Watch and share', 'War of Dots Replays', 'Browse tournaments or open a recording', '#5cc8ff', 1],
  tournament: ['netherlands', 'Bracket', '', '', '#ffb938', 1.3],
  archive: ['caribbean', 'Replay archive', '', '', '#7fe0c3', 1.1],
  score: ['egypt', '', '', '', '#ff7a66', 2],
  invite: ['normandy', 'Room invite', 'Join room', 'War of Dots multiplayer', '#8fe36b', 2.2],
  lobby: ['ganges', 'Multiplayer', 'Play War of Dots', 'Start from a replay', '#5cc8ff', 2.4],
  experiment: ['vietnam', 'Custom game', 'Experiment mode', 'Choose a map and create a room', '#c79bff', 1.4],
  resume: ['indonesia', 'Multiplayer', 'Continue replay', 'Opens in the original browser', '#ffb938', 2.1],
  legacy: ['east_africa', 'Older link', 'Drafting board', 'Choose captains and draft teams', '#f2a65a', 1.7],
  missing: ['yellow_sea', 'Not found', 'Replay unavailable', 'Check the link or browse other replays', '#ff8f7a', 1.9],
};
const fields = new Map();
export async function pageCard(kind, options = {}) {
  const [key, defaultTag, defaultTitle, defaultSub, accent, zoom] = art[kind];
  const { tag = defaultTag, title = defaultTitle, sub = defaultSub } = options;
  if (!fields.has(key)) {
    const terrain = terrainFor(geo[key]);
    const image = await loadImage(
      ['experiment', 'missing'].includes(kind) ? terrain : battlefieldPicture(terrain, geo[key], 'classic'),
    );
    const { front, city } = formation(terrain, geo[key]);
    fields.set(key, { image, front: [front[0] / 1200, front[1] / 675], city: [city[0] / 1200, city[1] / 675] });
  }
  const data = fields.get(key);
  const canvas = createCanvas(1200, 630);
  const c = canvas.getContext('2d');
  const { map, rect, text, width: measure } = painter(c, data.image);
  const ink = '#0b1526',
    white = '#eef4f0',
    blue = '#8cc0ee',
    red = '#ff9694';
  const focus = ['invite', 'legacy', 'archive'].includes(kind)
    ? data.city
    : ['board', 'score', 'lobby', 'resume'].includes(kind)
      ? data.front
      : [0.5, 0.5];
  function dot(x, y, r, color) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  function label(s, x, y, size, color, w, align = 'left', weight = 700) {
    c.save();
    c.shadowColor = '#09132080';
    c.shadowBlur = 9 * c.getTransform().a;
    c.shadowOffsetY = 3 * c.getTransform().a;
    text(s, x, y, size, color, w, align, weight);
    c.restore();
  }
  function shadow(x, y, endX, endY, stops) {
    const g = c.createLinearGradient(x, y, endX, endY);
    for (const [at, color] of stops) g.addColorStop(at, color);
    rect(0, 0, 1200, 630, g);
  }
  function disk(x, y, r, color) {
    dot(x, y + 5, r + 4, '#020b1880');
    dot(x, y, r + 3, ink);
    dot(x, y, r, color);
  }
  function ring(x, y, r, color, w = 7, dash = [], start = 0, end = 2 * Math.PI) {
    c.save();
    c.setLineDash(dash);
    c.strokeStyle = color;
    c.lineWidth = w;
    c.beginPath();
    c.arc(x, y, r, start, end);
    c.stroke();
    c.restore();
  }
  function shape(points, fill) {
    c.beginPath();
    for (const [x, y] of points) c.lineTo(x, y);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  }
  function crown(x, y) {
    shape(
      [
        [x - 24, y - 14],
        [x - 10, y - 4],
        [x, y - 21],
        [x + 10, y - 4],
        [x + 24, y - 14],
        [x + 18, y + 12],
        [x - 18, y + 12],
      ],
      ink,
    );
    rect(x - 17, y + 15, 34, 5, ink);
  }
  map(0, 0, 1200, 630, focus, zoom);
  shadow(0, 630, 0, 260, [
    [0, '#101923a6'],
    [0.42, '#10192368'],
    [1, '#10192300'],
  ]);
  shadow(0, 0, 0, 140, [
    [0, '#10192335'],
    [1, '#10192300'],
  ]);
  const chip = Math.min(1108, measure(tag, 38, 500) + 42);
  rect(46, 38, chip, 64, '#10171db5', 13);
  rect(46, 38, chip, 64, accent + '20', 13);
  text(tag, 46 + chip / 2, 70, 38, white, chip - 26, 'center', 500);
  if (kind === 'missing') ring(610, 244, 79, white, 8, [18, 22]);
  if (kind === 'board') {
    for (const s of [-1, 1]) {
      const x = 600 + s * 157;
      disk(x, 248, 46, s < 0 ? blue : red);
      crown(x, 248);
    }
  }
  label(title, 46, 457, 103, white, 1108);
  if (kind === 'invite' && options.digit !== undefined) {
    // Fixed slots let the Worker compose any room code using ten rendered digits.
    for (let i = 0; i < 4; i++) label(String(options.digit), 600 + i * 72, 457, 103, white, 71, 'center');
  }
  label(sub, 48, 556, 46, '#d6dfe2', 1104, 'left', 500);

  return canvas;
}
