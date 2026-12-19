// Layouts A–E from Claude Fable 5.2, F–J from Claude Opus 5.5, K–O from Gemini Neon.
// Positions are in the 1200 × 630 social image, also drawn at 1/3 scale in the picker.
const matchLayouts = [
  'Classic',
  'Edge rails',
  'Top line',
  'Corner stack',
  'Opposite corners',
  'Broadcast',
  'Netplay',
  'Team rails',
  'Corner card',
  'Dot roster',
  'Pulse horizon',
  'Opening curve',
  'Tempo ribbon',
  'Survey plate',
  'Atlas index',
].map((name) => ({ name }));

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

function drawMatch(p, data, item, recording, variant, classic = null) {
  const { c, map, dot, rect, line, text } = p;
  const { people, groups, ffa } = data;
  const { mode, short: time } = item.meta;
  const terrain = item.matchMap;
  const version = item.row?.version || recording?.version;
  const release = version ? 'v' + version : '';
  const join = (...parts) => parts.filter(Boolean).join(' · ');
  const meta = join(mode, terrain);
  const white = '#fff',
    muted = '#e4ebf5',
    ink = 'rgba(7,14,24,.85)',
    orange = '#ff9a37';
  const colors = ['#72b7ff', '#ff8177', '#de97ff', '#ffad58', '#5cea87', '#59dfff', '#ffafd0', '#f3ec56', '#efab84', '#e1e3ed'];
  const palette = ffa ? people.map((q) => colors[q.side]) : colors.slice(0, 2);
  const names = ffa
    ? people.map((q) => q.name)
    : groups.map((group) => group[0].name + (group.length > 1 ? ' +' + (group.length - 1) : ''));
  const curves = recording?.lines?.filter((row) => row.length > 1) || [];
  map(0, 0, 1200, 630);

  const shade = (...args) => mapFade(p, ...args);
  const bottom = (height = 235) => shade(0, 630, 0, 630 - height, 0.95);
  const top = (height = 150) => shade(0, 0, 0, height, 0.82);
  function label(str, x, y, size = 38, color = white, width = 1100, align = 'left', weight = 700) {
    c.save();
    c.shadowColor = 'rgba(1,7,16,.85)';
    c.shadowBlur = 6 * c.getTransform().a;
    c.shadowOffsetY = 2 * c.getTransform().a;
    text(str, x, y, size, color, width, align, weight);
    c.restore();
  }
  function measure(s, size) {
    c.font = '700 ' + size + 'px Inter, sans-serif';
    c.letterSpacing = -size * 0.025 + 'px';
    return c.measureText(s).width;
  }
  function brand(x = 44, y = 56, s = 'War of Dots Replays') {
    dot(x + 12, y, 12, orange);
    label(s, x + 38, y, 35, white, 570, 'left', 500);
  }
  function chips(values, x, y, align = 'left', fill = ink) {
    const entries = values.filter(Boolean);
    const widths = entries.map((v) => Math.ceil(measure(v, 36)) + 40);
    const width = widths.reduce((a, b) => a + b + 12, -12);
    if (align === 'right') x -= width;
    if (align === 'center') x -= width / 2;
    entries.forEach((v, i) => {
      rect(x, y - 29, widths[i], 58, fill, 12);
      text(v, x + widths[i] / 2, y, 36, white, widths[i] - 28, 'center');
      x += widths[i] + 12;
    });
  }
  function dots(x, y, w, r = 15, colors = palette) {
    const step = Math.min(w / Math.max(1, colors.length - 1), r * 3.6);
    const start = x - (step * (colors.length - 1)) / 2;
    colors.forEach((color, i) => {
      dot(start + i * step, y, r + 3, '#09111de0');
      dot(start + i * step, y, r, color);
    });
  }
  function versus(y, size = 62, edges = false) {
    label(names[0], edges ? 44 : 553, y, size, palette[0], 510, edges ? 'left' : 'right');
    label('vs', 600, y, 41, white, 70, 'center', 500);
    label(names[1], edges ? 1156 : 647, y, size, palette[1], 510, edges ? 'right' : 'left');
  }
  // Fit whole names at a readable size, reserving room for the number left over.
  function lineup(x, y, width, size = 56, withDots = false) {
    const shown = [];
    const gap = withDots ? 32 : measure(' vs ', size * 0.76);
    const remaining = (n) => (n ? measure('+' + n, 38) + 35 : 0);
    let used = 0;
    for (const name of names) {
      const span = measure(name, size) + (withDots ? 42 : 0);
      const next = used + span + (shown.length ? gap : 0);
      if (shown.length && next + remaining(names.length - shown.length - 1) > width) break;
      shown.push(name);
      used = next;
    }
    if (!ffa && shown.length < 2) {
      const w = (width - 80) / 2;
      label(names[0], x, y, size, palette[0], w);
      label('vs', x + width / 2, y, 38, white, 70, 'center', 500);
      label(names[1], x + width, y, size, palette[1], w, 'right');
      return;
    }
    shown.forEach((name, i) => {
      if (i) {
        if (!withDots) label('vs', x + gap / 2, y, size * 0.76, white, gap, 'center', 500);
        x += gap;
      }
      if (withDots) {
        dot(x + 13, y, 13, palette[i]);
        x += 42;
      }
      const w = Math.min(measure(name, size), width - remaining(names.length - shown.length) - (withDots ? 42 : 0));
      label(name, x, y, size, palette[i], w);
      x += w;
    });
    if (shown.length < names.length) label('+' + (names.length - shown.length), x + 24, y, 38, white);
  }
  function pair(x, y, w, size = 55, step = 66) {
    for (let i = 0; i < 2; i++) {
      dot(x + 14, y + i * step, 14, palette[i]);
      label(names[i], x + 46, y + i * step, size, palette[i], w - 46);
    }
  }
  function stripe(y, x = 0, w = 1200) {
    palette.forEach((color, i) => rect(x + (i * w) / palette.length, y, w / palette.length + 0.5, 6, color));
  }
  // Always use one shared vertical scale. Only the opening samples enter the gallery.
  function chart(x, y, w, h, stroke = 6) {
    const low = Math.min(...curves.flat()),
      high = Math.max(...curves.flat());
    const range = Math.max(1, high - low);
    line(x, y + h + 5, x + w, y + h + 5, '#ffffff50', 2);
    c.save();
    c.lineJoin = c.lineCap = 'round';
    curves.forEach((values, side) => {
      const color = palette[side] || white;
      const path = new Path2D();
      values.forEach((v, i) => {
        const px = x + (w * i) / (values.length - 1);
        const py = y + (h * (high - v)) / range;
        if (i === 0) path.moveTo(px, py);
        else path.lineTo(px, py);
      });
      c.strokeStyle = '#050b1599';
      c.lineWidth = stroke + 4;
      c.stroke(path);
      c.strokeStyle = color;
      c.lineWidth = stroke;
      c.stroke(path);
    });
    c.restore();
  }
  switch (variant) {
    case 0:
      if (classic) {
        teamShadows(p, classic.redLeft);
        if (classic.redLeft) {
          names.reverse();
          palette.reverse();
        }
        top(189);
        bottom(205);
        classic.troops();
        classic.header();
        // Share the available width in proportion to the two handles, including
        // when a short handle faces a very long one.
        const gap = 88,
          available = 1108 - gap;
        const widths = names.map((n) => measure(n, 90));
        const scale = Math.min(1, available / (widths[0] + widths[1]));
        const size = 90 * scale;
        const middle = 46 + widths[0] * scale + gap / 2;
        label(names[0], 46, 551, size, palette[0], widths[0] * scale + 1);
        label('vs', middle, 551, 47, white, gap - 12, 'center', 500);
        label(names[1], middle + gap / 2, 551, size, palette[1], widths[1] * scale + 1);
        break;
      }
      // Preserve the original card in the previous round.
      top();
      bottom(255);
      brand();
      lineup(46, 486, 1108, ffa ? 51 : 62);
      chips([time, release, mode, terrain], 44, 571, 'left', '#08121fd9');
      break;
    case 1:
      shade(0, 0, 190, 0);
      shade(1200, 0, 1010, 0);
      top(120);
      bottom(140);
      brand(409, 55);
      for (let i = 0; i < 2; i++) {
        c.save();
        c.translate(i ? 1131 : 69, 315);
        c.rotate(i ? Math.PI / 2 : -Math.PI / 2);
        if (ffa)
          dots(
            0,
            0,
            360,
            20,
            groups[i].map((q) => palette[q.side]),
          );
        else label(names[i], 0, 0, 63, palette[i], 548, 'center');
        c.restore();
      }
      label(join(mode, terrain, time), 600, 572, 46, white, 920, 'center');
      break;
    case 2:
      top(205);
      bottom(144);
      if (ffa) {
        label(mode, 600, 67, 67, white, 580, 'center');
        dots(600, 131, 490);
      } else versus(73);
      brand(44, 570);
      chips([time, !ffa && mode, terrain], 1156, 570, 'right');
      break;
    case 3:
      top();
      bottom(270);
      brand();
      pair(45, 481, 625, 58, 76);
      if (ffa) dots(184, 409, 235, 11, palette.slice(2));
      label(meta, 1155, 475, 39, muted, 458, 'right');
      label(time, 1155, 556, 87, white, 465, 'right');
      break;
    case 4:
      top(200);
      bottom(190);
      label(ffa ? mode : names[0], 44, 70, 64, ffa ? white : colors[0], 535);
      chips([time, !ffa && mode, terrain], 1156, 66, 'right');
      brand(44, 566);
      if (ffa) {
        const extra = names.length - 2;
        label(names[0], 44, 135, 49, palette[0], 510);
        label(names[1], 1156, 566, 54, palette[1], 648, 'right');
        label('+' + extra + ' more', 1156, 506, 36, white, 500, 'right');
      } else label(names[1], 1156, 566, 64, colors[1], 664, 'right');
      break;
    case 5:
      top();
      bottom(253);
      brand();
      label(join(!ffa && mode, terrain, release), 600, 451, 37, white, 1030, 'center');
      rect(46, 490, 1108, 102, ink, 16);
      label(ffa ? mode : names[0], 78, 541, 49, ffa ? white : colors[0], 385);
      label(time, 600, 541, 62, white, 230, 'center');
      if (ffa) dots(945, 541, 320, 13);
      else label(names[1], 1122, 541, 49, colors[1], 385, 'right');
      break;
    case 6:
      rect(0, 0, 1200, 106, '#071322d9');
      stripe(106);
      brand(44, 53, 'War of Dots');
      label(meta, 630, 54, 39, muted, 515, 'center');
      label(time, 1156, 54, 58, white, 232, 'right');
      bottom(191);
      if (ffa) {
        // Keep the whole FFA roster visible as two evenly spaced rows.
        bottom(205);
        groups.forEach((group, j) => {
          const width = 1124 / group.length;
          group.forEach((q, i) => label(q.name, 38 + width * (i + 0.5), 523 + 55 * j, 42, palette[q.side], width - 30, 'center'));
        });
      } else versus(558, 62, true);
      break;
    case 7:
      if (ffa) {
        shade(0, 0, 435, 0, 0.89, '4,12,25');
        shade(1200, 0, 765, 0, 0.89, '4,12,25');
      } else teamShadows(p, false);
      top(189);
      bottom(110);
      label(time, 600, 63, 66, white, 360, 'center');
      label(meta, 600, 128, 38, muted, 700, 'center');
      groups.forEach((group, i) => {
        const x = i ? 1160 : 40;
        group.forEach((q, j) => {
          const y = 330 + (j - (group.length - 1) / 2) * 57;
          const color = ffa ? palette[q.side] : colors[i];
          dot(i ? x - 12 : x + 12, y, 12, color);
          label(
            q.name,
            x + (i ? -40 : 40),
            y,
            group.length === 1 ? 56 : ffa ? 40 : j === 0 ? 45 : 38,
            ffa || !j ? color : white,
            group.length === 1 ? 434 : 369,
            i ? 'right' : 'left',
          );
        });
      });
      brand(408, 578);
      break;
    case 8:
      shade(0, 0, 0, 130, 0.65);
      brand();
      rect(38, 357, 602, 235, ink, 17);
      label(time, 65, 411, 63, white, 201);
      label(ffa ? terrain : meta, 612, 414, 36, muted, 320, 'right');
      if (ffa) {
        label(mode, 68, 483, 49);
        dots(337, 549, 504, 16);
      } else pair(66, 483, 544, 46, 60);
      break;
    case 9:
      top(125);
      brand();
      chips([meta], 1156, 57, 'right');
      rect(0, 516, 1200, 114, ink);
      rect(944, 516, 256, 114, '#060b12');
      label(time, 1072, 573, 57, white, 212, 'center');
      lineup(38, 573, 874, ffa ? 39 : 50, true);
      break;
    case 10:
      top();
      bottom(292);
      brand();
      chips([meta], 1156, 55, 'right');
      lineup(44, 484, curves.length ? 675 : 1112, 49);
      chips([time, release], 44, 567, 'left', '#ffffff28');
      if (curves.length) {
        label('Opening troops', 1155, 439, 34, white, 400, 'right');
        chart(765, 484, 387, 96);
      }
      break;
    case 11:
      shade(0, 0, 584, 0, 0.94);
      brand(43, 52, 'War of Dots');
      label(ffa ? terrain : meta, 44, 114, 40, white, 440);
      if (ffa) {
        label(mode, 44, 202, 62);
        dots(238, 277, 360, 16);
      } else pair(44, 204, 424, 53, 74);
      if (curves.length) {
        label('Opening troops', 44, 363, 35, muted);
        chart(47, 404, 373, 97);
        label(join(time, release), 44, 568, 44, white, 417);
      } else label(time, 44, 496, 83);
      break;
    case 12:
      top(155);
      bottom(276);
      brand(44, 55, 'War of Dots');
      label(join(!ffa && mode, terrain, time, release), 1156, 56, 40, white, 805, 'right');
      if (curves.length) {
        label('Opening troops', 45, 464, 34, white, 270);
        chart(341, 426, 808, 74, 5);
      } else stripe(491, 44, 1112);
      if (ffa) {
        label(mode, 600, 561, 59, white, 395, 'center');
        groups.forEach((group, i) =>
          dots(
            i ? 979 : 221,
            560,
            298,
            17,
            group.map((q) => palette[q.side]),
          ),
        );
      } else versus(566, 55, true);
      break;
    case 13:
      top(210);
      brand(48, 53, 'WAR OF DOTS');
      label(terrain, 46, 119, 61, '#ffe39a', 616);
      chips([mode, time], 1154, 70, 'right');
      rect(42, 436, 641, 153, ink, 12);
      rect(42, 436, 8, 153, orange, 4);
      if (ffa) {
        lineup(76, 485, 570, 42, true);
        dots(360, 547, 502, 16);
      } else pair(72, 481, 581, 51, 64);
      if (release) chips([release], 1154, 557, 'right');
      break;
    case 14:
      top(220);
      brand(44, 52, join('War of Dots', release));
      label(terrain, 44, 121, 63, '#fff9ed', 735);
      const w = measure(mode, 36) + 46;
      rect(1156 - w, 27, w, 54, orange, 8);
      text(mode, 1156 - w / 2, 54, 36, '#0a111b', w, 'center');
      label(time, 1156, 128, 61, white, 379, 'right');
      rect(43, 502, 1114, 92, ink, 12);
      if (ffa) {
        lineup(75, 549, 1048, 48, true);
      } else {
        dot(85, 548, 15, colors[0]);
        dot(1115, 548, 15, colors[1]);
        label(names[0], 119, 548, 52, colors[0], 421);
        label('vs', 600, 548, 39, white, 78, 'center');
        label(names[1], 1081, 548, 52, colors[1], 421, 'right');
      }
      break;
  }
}
