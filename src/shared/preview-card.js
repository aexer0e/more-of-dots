// Shared by the site build, desktop, and browser. All positions are in 1200 x 630 card pixels.
import { draftTroops } from './draft-replay.js';
import { matchType } from '../../share/src/replay.js';
import { isNationsGame } from './nations.js';
import { mapCodeLabel } from './map-codes.js';

export const CARD_VERSION = 7;

export function clock(frames) {
  const seconds = Math.floor(frames / 30);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

// Older recordings store only a number. The game's numbered table prefers
// Zolamare for shared IDs. An explicit asset folder always takes precedence.
function numberedFamily(n) {
  if ((n >= 33 && n <= 45) || (n >= 51 && n <= 56) || (n >= 106 && n <= 108) || (n >= 206 && n <= 214)) return 'Zolamare';
  if (n <= 32 || (n >= 46 && n <= 50) || (n >= 100 && n <= 105) || (n >= 200 && n <= 205)) return 'Fahero';
  if ((n >= 300 && n <= 309) || [400, 500, 600, 700, 800].includes(n)) return 'FFA';
  return '';
}

export function mapName(ref) {
  const path = String(ref ?? '').trim().replace(/^vanilla:/, '').replaceAll('\\', '/');
  const name = path.split('/').pop().replace(/\.png$/i, '');
  if (!name || name.startsWith('#') || /^[a-f0-9]{64}$/i.test(name)) return 'Custom map';
  const family = /(?:^|\/)(fahero|zolamare|eronion|custom)_maps\//i.exec(path)?.[1].toLowerCase();
  const number = /^(?:map\s*)?(\d+)$/i.exec(name)?.[1];
  if (number) {
    const title = family === 'custom' ? 'FFA' : family ? family[0].toUpperCase() + family.slice(1) : numberedFamily(Number(number));
    return title ? title + ' ' + number : number;
  }
  return name.replaceAll('_', ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

export function previewMap({ mapKey, label, ref, codes, nations }) {
  if (nations || mapKey?.startsWith('nations:')) return '';
  if (mapKey?.startsWith('custom:')) {
    const fallback = /^\d{1,10}$/.test(label) ? String(label) : 'Custom map';
    return mapCodeLabel(mapKey, fallback, codes);
  }
  if (label && !/^(?:#|map\s*\d+$)|[\\/]|\.png$/i.test(label)) return String(label);
  return mapName(mapKey?.startsWith('vanilla:') ? mapKey : ref ?? label);
}

export function draftTeams(players) {
  return [0, 1].map((team) => players.filter((p) => p.team === team).sort((a, b) => Number(b.captain) - Number(a.captain)));
}

// Ordinary co-op teammates control a single side. In drafts each player has a
// separate starting colour, so group by team only after looking up each side.
export function matchFacts({ players, frames, version, troops, draft, label, mode, series, mapKey, codes, teamTroops }, layout) {
  const map = layout?.map;
  const sides = players.length ? players : ['Unknown', 'Unknown'];
  const groups = draft ? draftTeams(draft) : sides.map((name, side) => name.split(' & ').map((name) => ({ name, side })));
  const ffa = groups.length > 2;
  const people = groups.flat();
  const centre = (group) => {
    const positions = group.map(({ side }) => {
      const units = ['infantry', 'motorised', 'tanks'].flatMap((k) => map?.[k]?.[side] ?? []);
      return units.length ? units.reduce((x, p) => x + p[0], 0) / units.length : NaN;
    });
    return positions.reduce((a, b) => a + b, 0) / group.length;
  };
  const redLeft = groups.length === 2 && centre(groups[1]) < centre(groups[0]);
  const nations = !draft && (isNationsGame(layout?.mode, map) || mapKey?.startsWith('nations:') || mode === 'Nations');
  const location = previewMap({ mapKey, label, ref: layout?.ref ?? map?.path, codes, nations });
  const format = draft
    ? groups.map((g) => g.length).join('v')
    : nations
      ? 'Nations'
      : matchType(layout?.mode, groups.length, Math.max(...groups.map((g) => g.length))).replace(/^(\d+P)$/, '$1 FFA');
  const lines = draft ? teamTroops ?? draftTroops(draft, troops) : troops;
  return {
    groups,
    people,
    ffa,
    redLeft,
    lines,
    charts: series ? seriesCharts(series, sides, frames) : [{ start: 0, end: 1, lines }],
    labels: [clock(frames), mode || format, location].filter(Boolean),
    version: version ? 'v' + version : '',
  };
}

// A series has a combined clock. Keep the gaps between games and carry
// each player's colour through side swaps without connecting separate matches.
function seriesCharts(games, players, frames) {
  let elapsed = 0;
  return games.map((game) => {
    const start = elapsed / frames;
    elapsed += game.frames;
    const lines = players.map((name) => game.troops?.[game.players.indexOf(name)]);
    return { start, end: elapsed / frames, lines: lines.every(Boolean) ? lines : null };
  });
}

const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
export function painter(c, image) {
  function rect(x, y, w, h, color, r = 0) {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }
  function map(x, y, w, h, focus = [0.5, 0.5], zoom = 1, r = 0) {
    const scale = Math.max(w / image.width, h / image.height) * zoom;
    const sw = w / scale,
      sh = h / scale;
    const sx = clamp(focus[0] * image.width - sw / 2, 0, image.width - sw);
    const sy = clamp(focus[1] * image.height - sh / 2, 0, image.height - sh);
    c.save();
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.clip();
    c.drawImage(image, sx, sy, sw, sh, x, y, w, h);
    c.restore();
    // One even veil over the terrain, as on the original shared replay cards.
    rect(x, y, w, h, 'rgba(13, 20, 26, 0.48)');
  }
  function font(size, weight) {
    c.font = weight + ' ' + size + 'px "Inter Card", sans-serif';
    c.letterSpacing = -size * 0.025 + 'px';
    c.textBaseline = 'middle';
  }
  function text(str, x, y, size, color, maxWidth, align = 'left', weight = 700, outline = null) {
    font(size, weight);
    const length = c.measureText(str).width;
    if (length > maxWidth) font(Math.max(31, (size * maxWidth) / length), weight);
    c.textAlign = align;
    if (outline) {
      c.save();
      c.strokeStyle = outline;
      c.lineWidth = 3;
      c.lineJoin = 'round';
      c.strokeText(str, x, y, maxWidth);
      c.restore();
    }
    c.fillStyle = color;
    c.fillText(str, x, y, maxWidth);
  }
  function width(s, size, weight = 700) {
    font(size, weight);
    return c.measureText(s).width;
  }
  return { c, map, rect, text, width };
}

function mapFade(p, x, y, tx, ty, opacity = 0.86, rgb = '3,9,18') {
  const g = p.c.createLinearGradient(x, y, tx, ty);
  g.addColorStop(0, 'rgba(' + rgb + ',' + opacity + ')');
  g.addColorStop(0.42, 'rgba(' + rgb + ',' + opacity * 0.72 + ')');
  g.addColorStop(1, 'rgba(' + rgb + ',0)');
  p.rect(0, 0, 1200, 630, g);
}

// Same edge falloff as Team rails. The order changes with the starting positions,
// never with the results. Keep the centre clear for the actual map.
function teamShadows(p, redLeft) {
  const blue = '24,57,85',
    red = '85,33,39';
  mapFade(p, 0, 0, 435, 0, 0.46, redLeft ? red : blue);
  mapFade(p, 1200, 0, 765, 0, 0.46, redLeft ? blue : red);
}

export function drawMatch(c, image, facts) {
  const p = painter(c, image);
  const { map, rect, text, width } = p;
  const { groups, people, ffa, redLeft, charts, labels, version } = facts;
  const classic = groups.length === 2 && people.length === 2;
  const inset = 40,
    white = '#eef4f0';
  const palette = ['#8cc0ee', '#ff9694', '#d3a6f2', '#f7b47e', '#8ed9a7', '#80d6e8', '#efbbd3', '#e4db89', '#e0ae90', '#d7dfe9'];
  const versionWidth = version ? Math.min(320, Math.ceil(width(version, 32, 500)) + 32) : 0;
  const nameWidth = 1200 - inset * 2 - (versionWidth ? versionWidth + 24 : 0);
  function header() {
    let x = inset;
    const widths = labels.map((s) => Math.ceil(width(s, 36, 500)) + 36);
    const scale = Math.min(1, (1120 - 12 * (labels.length - 1)) / widths.reduce((a, b) => a + b, 0));
    labels.forEach((s, i) => {
      const w = widths[i] * scale;
      rect(x, 32, w, 59, i ? '#10171db5' : '#467ba8bf', 12);
      text(s, x + w / 2, 61.5, 36 * scale, white, w - 20, 'center', 500);
      x += w + 12;
    });
    if (version) {
      const x = 1200 - inset - versionWidth;
      rect(x, 546, versionWidth, 52, '#10171db5', 12);
      text(version, x + versionWidth / 2, 572, 32, white, versionWidth - 20, 'center', 500);
    }
  }

  function name(s, x, y, size, color, max, align = 'left') {
    c.save();
    c.shadowColor = '#091320a6';
    c.shadowBlur = 7 * c.getTransform().a;
    c.shadowOffsetY = 2 * c.getTransform().a;
    text(s, x, y, size, color, max, align, 700, '#16202a55');
    c.restore();
  }
  function troops() {
    const bottom = ffa ? 436 : classic ? 482 : 534;
    const height = bottom - 120;
    c.save();
    c.lineJoin = c.lineCap = 'round';
    for (const { start, end, lines } of charts) {
      if (!lines?.length) continue;
      // A shared zero baseline preserves relative army sizes. Straight segments
      // keep interpolated points within the sampled range even at sharp turns.
      let peak = 0;
      for (const row of lines) for (const value of row) peak = Math.max(peak, value);
      if (!peak) continue;
      const w = lines.length > 5 ? 4.5 : lines.length > 2 ? 5.5 : 7;
      const x0 = 1200 * start + (start > 0 ? 6 : 0);
      const x1 = 1200 * end - (end < 1 ? 6 : 0);
      if (x1 <= x0) continue;
      lines.forEach((row, i) => {
        if (row.length < 2 || !row.some(Boolean)) return;
        const step = (x1 - x0) / (row.length - 1);
        let last = row.length - 1;
        while (last > 0 && !row[last] && !row[last - 1]) last--;
        c.beginPath();
        for (let j = 0; j <= last; j++) {
          const y = bottom - (row[j] / peak) * height;
          if (j === 0) c.moveTo(x0, y);
          else c.lineTo(x0 + j * step, y);
        }
        c.lineWidth = w + 3;
        c.strokeStyle = '#101b2859';
        c.stroke();
        c.lineWidth = w;
        c.strokeStyle = palette[i] + 'e6';
        c.stroke();
      });
    }
    c.restore();
  }
  function rails() {
    const top = 336 - (Math.max(...groups.map((g) => g.length)) - 1) * 33;
    groups.forEach((group, team) => {
      const right = redLeft ? 1 - team : team;
      group.forEach((q, j) => name(q.name, right ? 1160 : inset, top + j * 66, 56, palette[team], 459, right ? 'right' : 'left'));
    });
  }
  function ffaRows() {
    const count = people.length;
    // Fractional widths vary a lot between rosters. Add a row before the smallest
    // name drops below 40px and keep a single type size across the entire list.
    const gap = 28;
    let n = 2;
    let size, rows;
    for (; ; n++) {
      rows = Array.from({ length: n }, (_, j) => people.slice(Math.ceil((j * count) / n), Math.ceil(((j + 1) * count) / n)));
      size = Math.min(
        56,
        ...rows.map((row, j) => {
          const available = (j === n - 1 ? nameWidth : 1200 - inset * 2) - gap * (row.length - 1);
          const total = row.reduce((a, q) => a + width(q.name, 56), 0);
          return Math.floor((56 * available) / total);
        }),
      );
      if (size >= 40 || n >= Math.min(count, 3)) break;
    }
    const spacing = n > 2 ? 60 : 66;
    const bottom = 566;
    for (let j = 0; j < n; j++) {
      const row = rows[j];
      const spans = row.map((q) => width(q.name, size));
      const used = spans.reduce((a, b) => a + b, 0) + gap * (row.length - 1);
      let x = 600 - used / 2;
      if (j === n - 1) x = Math.min(x, inset + nameWidth - used);
      const y = bottom - (n - j - 1) * spacing;
      row.forEach((q, k) => {
        name(q.name, x, y, size, palette[q.side], spans[k] + 1);
        x += spans[k] + gap;
      });
    }
  }
  function label(str, x, y, size = 38, color = white, width = 1100, align = 'left', weight = 700) {
    c.save();
    c.shadowColor = 'rgba(1,7,16,.50)';
    c.shadowBlur = 6 * c.getTransform().a;
    c.shadowOffsetY = 2 * c.getTransform().a;
    text(str, x, y, size, color, width, align, weight);
    c.restore();
  }
  function duel() {
    const names = groups.map((g) => g[0].name);
    const colors = palette.slice(0, 2);
    if (redLeft) {
      names.reverse();
      colors.reverse();
    }
    // Share the available width in proportion to the two handles, including
    // when a short handle faces a very long one.
    const gap = 88,
      available = nameWidth - 12 - gap;
    const widths = names.map((n) => width(n, 90));
    const scale = Math.min(1, available / (widths[0] + widths[1]));
    const size = 90 * scale;
    const middle = 46 + widths[0] * scale + gap / 2;
    label(names[0], 46, 551, size, colors[0], widths[0] * scale + 1);
    label('vs', middle, 551, 47, white, gap - 12, 'center', 500);
    label(names[1], middle + gap / 2, 551, size, colors[1], widths[1] * scale + 1);
  }
  map(0, 0, 1200, 630);
  if (ffa) {
    const fade = c.createLinearGradient(0, 630, 0, 280);
    fade.addColorStop(0, '#101923ac');
    fade.addColorStop(0.46, '#10192373');
    fade.addColorStop(1, '#10192300');
    rect(0, 0, 1200, 630, fade);
  } else {
    teamShadows(p, redLeft);
    mapFade(p, 0, 0, 0, 189, 0.25);
    mapFade(p, 0, 630, 0, classic ? 395 : 520, classic ? 0.56 : 0.28);
  }
  troops();
  if (classic) duel();
  else if (ffa) ffaRows();
  else rails();
  header();
}
