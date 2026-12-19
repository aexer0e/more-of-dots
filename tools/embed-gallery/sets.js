// CLI design parameters in gallery order, three each from Fable, Opus and Neon.
// Each set uses the same labels, palette and opening troop lines across formats.
const coordinatedSets = [
  {
    name: 'Field Glass',
    accent: '#f2b632',
    ink: '#0b1220',
    blue: '#62b4ff',
    red: '#ff7a66',
    radius: 12,
    labelSize: 38,
    inset: 40,
    teamSize: 56,
    teamSpacing: 66,
    railsY: 336,
    shade: 0.84,
  },
  {
    name: 'Dispatch',
    accent: '#f2b83a',
    ink: '#0b1220',
    blue: '#63b4ff',
    red: '#ff7a66',
    radius: 0,
    labelSize: 37,
    inset: 44,
    teamSize: 56,
    teamSpacing: 66,
    railsY: 300,
    shade: 0.84,
  },
  {
    name: 'Velvet',
    accent: '#ff5f7e',
    ink: '#140f1f',
    blue: '#6fb6ff',
    red: '#ff8a70',
    radius: 24,
    labelSize: 37,
    inset: 40,
    teamSize: 54,
    teamSpacing: 64,
    railsY: 340,
    shade: 0.82,
  },
  {
    name: 'Prime Time',
    accent: '#f2b632',
    ink: '#0a1120',
    blue: '#4fb0ff',
    red: '#ff6f5f',
    radius: 6,
    labelSize: 38,
    inset: 40,
    teamSize: 54,
    teamSpacing: 66,
    railsY: 352,
    shade: 0.86,
  },
  {
    name: 'Nightfall',
    accent: '#f2b632',
    ink: '#0a0e16',
    blue: '#5cb8ff',
    red: '#ff7a66',
    radius: 6,
    labelSize: 38,
    inset: 44,
    teamSize: 54,
    teamSpacing: 66,
    railsY: 330,
    shade: 0.82,
  },
  {
    name: 'Tactical',
    accent: '#f2b53a',
    ink: '#0a1019',
    blue: '#5fbaff',
    red: '#ff7b66',
    radius: 4,
    labelSize: 38,
    inset: 40,
    teamSize: 54,
    teamSpacing: 66,
    railsY: 340,
    shade: 0.84,
  },
  {
    name: 'Tactical HUD',
    accent: '#f5b82e',
    ink: '#0b111a',
    blue: '#58b8ff',
    red: '#ff6b63',
    radius: 6,
    labelSize: 38,
    inset: 38,
    teamSize: 54,
    teamSpacing: 64,
    railsY: 356,
    shade: 0.86,
  },
  {
    name: 'Replay Theater',
    accent: '#f4b63d',
    ink: '#0d121b',
    blue: '#5cb8ff',
    red: '#ff7369',
    radius: 8,
    labelSize: 38,
    inset: 38,
    teamSize: 54,
    teamSpacing: 64,
    railsY: 358,
    shade: 0.86,
  },
  {
    name: 'Airy Atlas',
    accent: '#E6A532',
    ink: '#0D1522',
    blue: '#66BCFF',
    red: '#FF7A6B',
    radius: 4,
    labelSize: 37,
    inset: 44,
    teamSize: 54,
    teamSpacing: 61,
    railsY: 342,
    shade: 0.76,
  },
];

function drawSet(p, data, item, recording, index) {
  const { c, map, rect, text } = p;
  const t = coordinatedSets[index];
  const { ink, inset, radius, shade } = t;
  const { groups, people, ffa } = data;
  // Each draft player has a separate deployment. Shared co-op players share one army.
  // Compare horizontal centres without sorting the actual map or the troop histories.
  const centre = (group) => group.reduce((x, person) => x + person.at[0], 0) / group.length;
  const redLeft = !ffa && centre(groups[1]) < centre(groups[0]);
  const palette = [t.blue, t.red, '#dfa2ff', '#ffb35f', '#63ed9f', '#59ddff', '#ffb8db', '#fff169', '#f5b493', '#e4e9ff'];
  const version = item.row?.version || recording?.version;
  const white = '#ffffff';
  const alpha = (hex, a) =>
    hex +
    Math.round(a * 255)
      .toString(16)
      .padStart(2, '0');
  const panel = alpha(ink, shade);
  const has = (...ids) => ids.includes(index);
  const width = (s, size) => {
    c.font = '700 ' + size + 'px Inter, sans-serif';
    c.letterSpacing = -size * 0.025 + 'px';
    return c.measureText(s).width;
  };
  function name(s, x, y, size, color, max, align = 'left') {
    c.save();
    c.shadowColor = '#000000df';
    c.shadowBlur = 7 * c.getTransform().a;
    c.shadowOffsetY = 2 * c.getTransform().a;
    text(s, x, y, size, color, max, align, 700, '#06101edb');
    c.restore();
  }
  function fade(x, y, x2, y2, opacity = shade) {
    const g = c.createLinearGradient(x, y, x2, y2);
    g.addColorStop(0, alpha(ink, opacity));
    g.addColorStop(0.46, alpha(ink, opacity * 0.8));
    g.addColorStop(1, alpha(ink, 0));
    rect(0, 0, 1200, 630, g);
  }
  function header() {
    const size = t.labelSize;
    const labels = [item.meta.mode, item.matchMap, version ? 'v' + version : null].filter(Boolean);
    const time = item.meta.short;
    const joined = has(1, 3, 5, 6, 7);
    const words = has(3, 4, 7) ? [labels.join(' · ')] : labels;
    const sequence = [time, ...words];
    const height = size + 25;
    let x = inset;
    const y = 32;
    const gap = joined ? 0 : 12;
    const widths = sequence.map((s) => Math.ceil(width(s, size)) + 38);
    if (joined) {
      const w = widths.reduce((a, b) => a + b, 0);
      c.save();
      c.beginPath();
      c.roundRect(x, y, w, height, radius);
      c.clip();
    }
    sequence.forEach((s, i) => {
      const timer = i === 0;
      const w = widths[i];
      if (has(4) && !timer) {
        name(s, x, y + height / 2, size, white, w);
      } else {
        rect(x, y, w, height, timer ? t.accent : alpha(ink, 0.91), joined ? 0 : radius);
        if (joined && i && !timer) rect(x, y + 11, 2, height - 22, '#ffffff51');
        text(s, x + w / 2, y + height / 2, size, timer ? ink : white, w - 20, 'center');
      }
      x += w + gap;
    });
    if (joined) c.restore();
  }

  // These series contain only opening-quarter observations, all on a common scale.
  function troops() {
    const rows = recording?.lines;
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
      const path = new Path2D();
      const step = 1200 / (row.length - 1);
      const y = row.map((v) => center + ((shift - v) * height) / range);
      path.moveTo(0, y[0]);
      for (let j = 1; j < row.length; j++) {
        const x = j * step;
        const from = y[j - 1],
          to = y[j];
        const a = (to - (y[j - 2] ?? from)) / 6;
        const b = ((y[j + 1] ?? to) - from) / 6;
        path.bezierCurveTo(x - (step * 2) / 3, from + a, x - step / 3, to - b, x, to);
      }
      c.lineWidth = w + (rows.length > 5 ? 5 : 6);
      c.strokeStyle = '#040a16e6';
      c.stroke(path);
      c.lineWidth = w;
      c.strokeStyle = palette[i];
      c.stroke(path);
    });
    c.restore();
  }
  function rails() {
    const spacing = t.teamSpacing;
    const count = Math.max(...groups.map((g) => g.length));
    const span = (count - 1) * spacing;
    const top = has(1) ? 174 : has(8) ? 554 - span : has(2) && ffa ? 548 - span : t.railsY - span / 2;
    groups.forEach((group, team) => {
      const i = redLeft ? 1 - team : team;
      const x = i ? 1200 - inset : inset;
      const align = i ? 'right' : 'left';
      const sign = i ? -1 : 1;
      const widthLimit = has(2, 5) ? 431 : 459;
      const size = has(1) && ffa && count > 3 ? t.teamSize - 5 : t.teamSize;
      const gutter = has(2, 5, 7) ? 20 : 0;
      const h = (group.length - 1) * spacing;
      if (has(2)) rect(i ? x - widthLimit : x, top - 42, widthLimit, h + 84, alpha(ink, 0.73), radius);
      if (has(3, 6)) {
        rect(i ? x - 400 : x, top + h + 41, 400, 5, palette[team]);
        if (has(6)) rect(i ? x - 400 : x, top - 43, 400, 4, palette[team]);
      }
      group.forEach((q, j) => {
        const color = palette[ffa ? q.side : team];
        const y = top + j * spacing;
        if (has(5, 7)) {
          const w = has(5) ? widthLimit : Math.min(widthLimit, width(q.name, size) + 42);
          const left = i ? x - w : x;
          rect(left, y - spacing / 2 + 2, w, spacing - 4, panel, radius);
          if (has(5)) rect(i ? x - 6 : x, y - spacing / 2 + 2, 6, spacing - 4, color);
        }
        if (has(4)) name(q.name, i ? 975 : 225, y, size, color, 406, 'center');
        else name(q.name, x + sign * gutter, y, size, color, widthLimit - 2 * gutter, align);
      });
    });
  }
  function ffaRows() {
    const count = people.length;
    // Fractional widths vary a lot between rosters. Add a row before the smallest
    // name drops below 40px and keep a single type size across the entire list.
    const gap = 28;
    let n = has(6, 4, 8) ? Math.ceil(count / 4) : 2;
    let size, rows;
    for (; ; n++) {
      rows = Array.from({ length: n }, (_, j) => people.slice(Math.ceil((j * count) / n), Math.ceil(((j + 1) * count) / n)));
      size = Math.min(
        t.teamSize,
        ...rows.map((row) => {
          const available = 1200 - inset * 2 - gap * (row.length - 1);
          const total = row.reduce((a, q) => a + width(q.name, t.teamSize), 0);
          return Math.floor((t.teamSize * available) / total);
        }),
      );
      if (size >= 40 || n >= Math.min(count, 3)) break;
    }
    const spacing = n > 2 ? 60 : 66;
    const bottom = has(3) ? 574 : 566;
    if (has(3)) {
      const y = bottom - (n - 1) * spacing - 43;
      rect(0, y, 1200, 630 - y, panel);
      palette.slice(0, count).forEach((color, i) => rect((i * 1200) / count, 623, 1200 / count + 1, 7, color));
    }
    for (let j = 0; j < n; j++) {
      const row = rows[j];
      const spans = row.map((q) => width(q.name, size));
      const used = spans.reduce((a, b) => a + b, 0) + gap * (row.length - 1);
      let x = has(8) ? inset : 600 - used / 2;
      const y = bottom - (n - j - 1) * spacing;
      row.forEach((q, k) => {
        name(q.name, x, y, size, palette[q.side], spans[k] + 1);
        x += spans[k] + gap;
      });
    }
  }
  if (item.classic) return drawMatch(p, data, item, recording, 0, { troops, redLeft, header });
  map(0, 0, 1200, 630);
  if (!ffa) {
    teamShadows(p, redLeft);
    mapFade(p, 0, 0, 0, 189, 0.82);
    mapFade(p, 0, 630, 0, 520, 0.95);
  } else if (has(1, 2, 5, 7)) {
    const depth = has(5, 7, 2) ? 340 : 530;
    const amount = has(5, 7, 2) ? 0.46 : 0.91;
    fade(0, 0, depth, 0, amount);
    fade(1200, 0, 1200 - depth, 0, amount);
  } else {
    fade(0, 630, 0, 280, 0.97);
  }
  if (ffa && has(4)) fade(0, 0, 0, 160, 0.78);
  // Draw on top of the edge shadows but underneath the rosters and chips.
  troops();
  if (!ffa || has(1, 2, 5, 7)) rails();
  else ffaRows();
  header();
}
