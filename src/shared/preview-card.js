// Shared by the site build, desktop, and browser. All positions are in 1200 x 630 card pixels.
import { matchType } from '../../share/src/replay.js';
import { isNationsGame } from './nations.js';

export function clock(frames) {
  const seconds = Math.floor(frames / 30);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function mapName(ref) {
  if (!ref) return 'Custom map';
  return String(ref)
    .replaceAll('\\', '/')
    .split('/')
    .pop()
    .replace(/\.png$/i, '')
    .replace(/^(?:map)?(\d+)$/i, 'Map $1')
    .replaceAll('_', ' ');
}

export function draftTeams(players) {
  return [0, 1].map((team) => players.filter((p) => p.team === team).sort((a, b) => Number(b.captain) - Number(a.captain)));
}

// Ordinary co-op teammates control a single side. In drafts each player has a
// separate starting colour, so group by team only after looking up each side.
export function matchFacts({ players, frames, version, troops, draft, label, mode }, layout) {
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
  const format = draft
    ? groups.map((g) => g.length).join('v')
    : isNationsGame(layout?.mode, map)
      ? 'Nations'
      : matchType(layout?.mode, groups.length, Math.max(...groups.map((g) => g.length))).replace(/^(\d+P)$/, '$1 FFA');
  // Exclude the finish from previews. Keep every side on the same time scale.
  let lines = troops?.map((row) => row.slice(0, Math.floor(row.length / 4)));
  if (draft && lines?.length) {
    const rows = lines;
    lines = groups.map((group) => rows[0].map((_, i) => group.reduce((n, p) => n + (rows[p.side]?.[i] || 0), 0)));
  }
  return {
    groups,
    people,
    ffa,
    redLeft,
    lines,
    labels: [clock(frames), mode || format, label || mapName(layout?.ref ?? map?.path), version && 'v' + version].filter(Boolean),
  };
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
      c.lineWidth = 5;
      c.lineJoin = 'round';
      c.strokeText(str, x, y, maxWidth);
      c.restore();
    }
    c.fillStyle = color;
    c.fillText(str, x, y, maxWidth);
  }
  function width(s, size) {
    font(size, 700);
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
  const blue = '8,30,62',
    red = '66,15,16';
  mapFade(p, 0, 0, 435, 0, 0.89, redLeft ? red : blue);
  mapFade(p, 1200, 0, 765, 0, 0.89, redLeft ? blue : red);
}

export function drawMatch(c, image, facts) {
  const p = painter(c, image);
  const { map, rect, text, width } = p;
  const { groups, people, ffa, redLeft, lines, labels } = facts;
  const classic = groups.length === 2 && people.length === 2;
  const inset = 40,
    ink = '#0b1220',
    white = '#fff';
  const palette = ['#62b4ff', '#ff7a66', '#dfa2ff', '#ffb35f', '#63ed9f', '#59ddff', '#ffb8db', '#fff169', '#f5b493', '#e4e9ff'];
  function header() {
    let x = inset;
    const widths = labels.map((s) => Math.ceil(width(s, 38)) + 38);
    const scale = Math.min(1, (1120 - 12 * (labels.length - 1)) / widths.reduce((a, b) => a + b, 0));
    labels.forEach((s, i) => {
      const w = widths[i] * scale;
      rect(x, 32, w, 63, i ? '#0b1220e8' : '#f2b632', 12);
      text(s, x + w / 2, 63.5, 38 * scale, i ? white : ink, w - 20, 'center');
      x += w + 12;
    });
  }

  function name(s, x, y, size, color, max, align = 'left') {
    c.save();
    c.shadowColor = '#000000df';
    c.shadowBlur = 7 * c.getTransform().a;
    c.shadowOffsetY = 2 * c.getTransform().a;
    text(s, x, y, size, color, max, align, 700, '#06101edb');
    c.restore();
  }
  function troops() {
    const rows = lines;
    if (!rows?.length) return;
    const values = rows.flat();
    const low = Math.min(...values),
      high = Math.max(...values);
    const range = Math.max(high - low, high * 0.1, 1);
    const shift = (high + low) / 2;
    // Let crowded histories spread out above the player rows. Keep the same
    // vertical scale for every side, including teams with similar strength.
    const height = ffa ? 276 : 318;
    const center = ffa ? 275 : 319;
    const w = rows.length > 5 ? 7.5 : rows.length > 2 ? 9 : 11;
    c.save();
    c.lineJoin = c.lineCap = 'round';
    rows.forEach((row, i) => {
      if (row.length < 2) return;
      c.beginPath();
      const step = 1200 / (row.length - 1);
      const y = row.map((v) => center + ((shift - v) * height) / range);
      c.moveTo(0, y[0]);
      for (let j = 1; j < row.length; j++) {
        const x = j * step;
        const from = y[j - 1],
          to = y[j];
        const a = (to - (y[j - 2] ?? from)) / 6;
        const b = ((y[j + 1] ?? to) - from) / 6;
        c.bezierCurveTo(x - (step * 2) / 3, from + a, x - step / 3, to - b, x, to);
      }
      c.lineWidth = w + (rows.length > 5 ? 5 : 6);
      c.strokeStyle = '#040a16e6';
      c.stroke();
      c.lineWidth = w;
      c.strokeStyle = palette[i];
      c.stroke();
    });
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
        ...rows.map((row) => {
          const available = 1200 - inset * 2 - gap * (row.length - 1);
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
      const y = bottom - (n - j - 1) * spacing;
      row.forEach((q, k) => {
        name(q.name, x, y, size, palette[q.side], spans[k] + 1);
        x += spans[k] + gap;
      });
    }
  }
  function label(str, x, y, size = 38, color = white, width = 1100, align = 'left', weight = 700) {
    c.save();
    c.shadowColor = 'rgba(1,7,16,.85)';
    c.shadowBlur = 6 * c.getTransform().a;
    c.shadowOffsetY = 2 * c.getTransform().a;
    text(str, x, y, size, color, width, align, weight);
    c.restore();
  }
  function duel() {
    const names = groups.map((g) => g[0].name);
    const colors = ['#72b7ff', '#ff8177'];
    if (redLeft) {
      names.reverse();
      colors.reverse();
    }
    // Share the available width in proportion to the two handles, including
    // when a short handle faces a very long one.
    const gap = 88,
      available = 1108 - gap;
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
    fade.addColorStop(0, '#0b1220f7');
    fade.addColorStop(0.46, '#0b1220c6');
    fade.addColorStop(1, '#0b122000');
    rect(0, 0, 1200, 630, fade);
  } else {
    teamShadows(p, redLeft);
    mapFade(p, 0, 0, 0, 189, 0.82);
    mapFade(p, 0, 630, 0, classic ? 425 : 520, 0.95);
  }
  troops();
  if (classic) duel();
  else if (ffa) ffaRows();
  else rails();
  header();
}
