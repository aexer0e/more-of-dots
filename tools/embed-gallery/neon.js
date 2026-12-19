const neonDesigns = [
  {
    name: 'Cinema Still',
    draw(p) {
      const { map, rect, dot, line, text, mark, title, kicker, stat, detail, people, groups, ffa, match, front, city, stats, colors } =
        p;
      rect(0, 0, 1200, 630, '#10141B');
      mark(54, 60, 34);
      text(title, 102, 43, 48, '#F8FAFC', 760, 'left', 700);
      text(detail, 102, 90, 26, '#9AA7B8', 760, 'left', 500);
      line(888, 24, 888, 98, '#273140', 2);
      text(stat, 1158, 43, 42, '#F8FAFC', 250, 'right', 700);
      text(kicker, 1158, 90, 26, '#9AA7B8', 250, 'right', 500);
      const bar = people.length ? people.map((u) => u.color) : colors.slice(0, 5);
      const bw = 1200 / Math.max(1, bar.length);
      for (let i = 0; i < bar.length; i++) rect(i * bw, 122, Math.ceil(bw) + 1, 6, bar[i]);
      map(0, 128, 1200, 362, front, match ? 1.55 : 1.2);
      rect(0, 490, 1200, 2, '#273140');
      const dup = people.length === 2 && people.some((u) => title.toLowerCase().includes(u.name.toLowerCase()));
      const g0 = groups[0] || [],
        g1 = groups[1] || [];
      if (people.length && !dup) {
        const rows = g1.length ? [g0, g1] : [g0];
        const ys = rows.length === 2 ? [533, 589] : [561];
        for (let r = 0; r < rows.length; r++) {
          const row = rows[r],
            sw = Math.floor(1100 / Math.max(1, row.length));
          for (let j = 0; j < row.length; j++) {
            const u = row[j],
              px = 42 + j * sw;
            dot(px + 9, ys[r], u.captain && !ffa ? 9 : 7, u.color);
            text(u.name, px + 26, ys[r], row.length > 3 ? 34 : 39, '#F1F5F9', sw - 34, 'left', u.captain ? 700 : 500);
          }
        }
      } else {
        for (let i = 0; i < 3; i++) {
          const st = stats[i],
            sx = 44 + i * 384,
            ac = (people[i] && people[i].color) || colors[i] || '#3B82F6';
          rect(sx, 522, 6, 76, ac, 3);
          text(st.value, sx + 22, 540, 44, '#F8FAFC', 322, 'left', 700);
          text(st.label, sx + 22, 588, 27, '#9AA7B8', 322, 'left', 500);
        }
      }
    },
  },
  {
    name: 'Diagonal Split',
    draw(p) {
      const {
        c,
        map,
        dot,
        line,
        text,
        wrap,
        mark,
        title,
        kicker,
        stat,
        detail,
        people,
        groups,
        ffa,
        match,
        front,
        city,
        stats,
        colors,
      } = p;
      const g0 = groups[0] || [],
        g1 = groups[1] || [];
      const cx = (y) => 664 - (168 * y) / 630;
      map(470, 0, 730, 630, front, 1.65);
      c.save();
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(664, 0);
      c.lineTo(496, 630);
      c.lineTo(0, 630);
      c.closePath();
      c.fillStyle = '#472582';
      c.fill();
      const sc =
        g0.length && g1.length && !ffa
          ? [g0[0].color, g1[0].color]
          : people.length
            ? people.slice(0, 5).map((u) => u.color)
            : colors.slice(0, 4);
      for (let i = 0; i < sc.length; i++) {
        const y0 = (630 * i) / sc.length,
          y1 = (630 * (i + 1)) / sc.length;
        c.beginPath();
        c.moveTo(cx(y0), y0);
        c.lineTo(cx(y0) + 18, y0);
        c.lineTo(cx(y1) + 18, y1);
        c.lineTo(cx(y1), y1);
        c.closePath();
        c.fillStyle = sc[i];
        c.fill();
      }
      c.restore();
      line(664, 0, 496, 630, '#F6F3FF', 3);
      mark(66, 56, 30);
      text(kicker, 102, 56, 27, '#F6F3FF', 280, 'left', 700);
      text(stat, 608, 56, 30, '#F6F3FF', 190, 'right', 700);
      line(46, 94, 602, 94, '#F6F3FF', 2);
      wrap(title, 46, 194, 60, '#FFFFFF', 512, 64, 2, 700);
      text(detail, 46, 294, 27, '#E5DBFF', 496, 'left', 500);
      line(46, 334, 536, 334, '#8566C2', 2);
      const dup = people.length === 2 && people.some((u) => title.toLowerCase().includes(u.name.toLowerCase()));
      const ringDot = (x, y, r, col) => {
        dot(x, y, r + 2, '#F6F3FF');
        dot(x, y, r, col);
      };
      if (people.length && !dup) {
        const rows = Math.max(g0.length, g1.length);
        const cols = g1.length ? [g0, g1] : [g0];
        const step = rows > 3 ? 48 : 44;
        for (let s = 0; s < cols.length; s++) {
          const bx = s ? 266 : 46,
            mw = cols.length === 1 ? 410 : 176;
          for (let r = 0; r < cols[s].length; r++) {
            const u = cols[s][r],
              ry = 374 + r * step;
            ringDot(bx + 9, ry, rows > 3 ? 7 : 8, u.color);
            text(u.name, bx + 26, ry, rows > 3 ? 28 : 30, '#FFFFFF', mw, 'left', u.captain ? 700 : 500);
          }
        }
        if (rows <= 3) {
          line(46, 502, 482, 502, '#8566C2', 2);
          for (let i = 0; i < 3; i++) {
            const st = stats[i],
              sx = 46 + i * 146;
            text(st.value, sx, 540, 34, '#FFFFFF', 134, 'left', 700);
            text(st.label, sx, 578, 22, '#E5DBFF', 134, 'left', 500);
          }
        }
      } else {
        for (let i = 0; i < 3; i++) {
          const st = stats[i],
            ry = 386 + i * 82,
            ac = (people[i] && people[i].color) || colors[i] || '#2563EB';
          if (i) line(46, ry - 41, 472, ry - 41, '#8566C2', 1.5);
          ringDot(55, ry, 7, ac);
          text(st.value, 76, ry, 42, '#FFFFFF', 226, 'left', 700);
          text(st.label, 472, ry, 27, '#E5DBFF', 162, 'right', 500);
        }
      }
    },
  },
  {
    name: 'Match Lobby',
    draw(p) {
      const { map, rect, dot, line, text, mark, title, kicker, stat, detail, people, groups, ffa, match, front, city, stats, colors } =
        p;
      const box = (x, y, w, h, bg, bd, r) => {
        rect(x - 1.5, y - 1.5, w + 3, h + 3, bd, r + 1.5);
        rect(x, y, w, h, bg, r);
      };
      rect(0, 0, 1200, 630, '#111620');
      box(28, 24, 1144, 78, '#192130', '#293548', 12);
      mark(66, 63, 30);
      text(title, 104, 63, 42, '#F8FAFC', 630, 'left', 700);
      if (kicker && stat) {
        text(stat, 1144, 63, 34, '#F8FAFC', 190, 'right', 700);
        line(934, 42, 934, 84, '#2F3D54', 2);
        text(kicker, 914, 63, 28, '#94A3B8', 168, 'right', 500);
      } else text(stat || kicker, 1144, 63, 32, '#F8FAFC', 360, 'right', 700);
      const g0 = groups[0] || [],
        g1 = groups[1] || [];
      const dup = people.length === 2 && people.some((u) => title.toLowerCase().includes(u.name.toLowerCase()));
      const showRoster = people.length > 0 && !dup;
      // When there is no roster, use the spare height for a map and a list of the page's main facts.
      if (!showRoster) {
        box(28, 123, 1144, 474, '#192130', '#293548', 14);
        map(44, 139, 644, 442, front, 1.08, 10);
        for (let i = 0; i < 3; i++) {
          const st = stats[i],
            y = 202 + 123 * i;
          const accent = people[i]?.color || colors[i];
          rect(723, y - 32, 8, 67, accent, 4);
          text(st.value, 754, y - 13, 47, '#f8fafc', 385);
          text(st.label, 754, y + 34, 32, '#b9c9df', 385, 'left', 500);
          if (i < 2) line(722, y + 66, 1136, y + 66, '#374459', 2);
        }
        text(detail, 722, 550, 30, '#b9c9df', 408, 'left', 500);
        return;
      }
      const rows = Math.max(1, g0.length, g1.length);
      const mapH = rows >= 4 ? 162 : rows === 3 ? 196 : rows === 2 ? 228 : rows === 1 ? 286 : 258;
      rect(26, 116, 1148, mapH + 4, '#293548', 14);
      map(28, 118, 1144, mapH, match ? front : city, match ? 1.9 : 1.65, 12);
      const my = 118 + mapH + 26;
      text(detail, 34, my, 26, '#CBD5E1', 520, 'left', 500);
      for (let i = 0; i < 3; i++) {
        const st = stats[i];
        text(st.value + ' ' + st.label, 1166 - (2 - i) * 196, my, 24, '#E2E8F0', 186, 'right', 700);
      }
      const ty = my + 28,
        th = 606 - ty,
        gap = rows >= 4 ? 8 : 12,
        rh = Math.floor((th - gap * (rows - 1)) / rows);
      const cols = g1.length ? [g0, g1] : [g0],
        cw = cols.length === 2 ? 562 : 1144;
      for (let s = 0; s < cols.length; s++) {
        const sx = 28 + s * 582;
        for (let r = 0; r < rows; r++) {
          const u = cols[s][r],
            sy = ty + r * (rh + gap),
            cy = sy + rh / 2;
          if (u) {
            box(sx, sy, cw, rh, '#192130', '#293548', 10);
            rect(sx + 9, sy + 8, 7, rh - 16, u.color, 3);
            dot(sx + 34, cy, rows >= 4 ? 8 : 10, u.color);
            const cap = u.captain && !ffa;
            text(u.name, sx + 54, cy, rows >= 4 ? 30 : 38, '#F8FAFC', cw - (cap ? 186 : 72), 'left', u.captain ? 700 : 500);
            if (cap) text('Captain', sx + cw - 18, cy, 24, u.color, 110, 'right', 700);
          } else rect(sx, sy, cw, rh, '#141B27', 10);
        }
      }
    },
  },
  {
    name: 'Atlas Lens',
    draw(p) {
      const {
        c,
        map,
        rect,
        dot,
        line,
        text,
        wrap,
        mark,
        title,
        kicker,
        stat,
        detail,
        people,
        groups,
        ffa,
        front,
        tank,
        city,
        stats,
        colors,
      } = p;
      rect(0, 0, 1200, 630, '#F3EFE6');
      map(16, 16, 1168, 598, [0.5, 0.5], 1.12);
      const dup = people.length === 2 && people.some((u) => title.toLowerCase().includes(u.name.toLowerCase()));
      const showRoster = people.length > 0 && !dup;
      const ph = showRoster ? 242 : 198,
        py = 590 - ph,
        cx = 934,
        cy = 266,
        R = 206;
      const cands = [
        { pt: front, tag: 'Frontline' },
        { pt: tank, tag: 'Units' },
        { pt: city, tag: 'City' },
      ];
      const proj = (pt) => [16 + 1168 * (0.5 + (pt[0] - 0.5) * 1.12), 315 + (((pt[1] - 0.5) * 1168 * 675) / 1200) * 1.12];
      let pick = cands[0];
      for (let i = 0; i < cands.length; i++) {
        const [lx, ly] = proj(cands[i].pt);
        if (lx > 58 && lx < 1140 && ly > 58 && ly < 570 && !(lx < 608 && ly > py - 26) && Math.hypot(lx - cx, ly - cy) > R + 38) {
          pick = cands[i];
          break;
        }
      }
      const [lx, ly] = proj(pick.pt),
        dist = Math.hypot(lx - cx, ly - cy);
      if (lx > 38 && lx < 1162 && ly > 38 && ly < 592 && dist > R + 24) {
        const ux = (cx - lx) / dist,
          uy = (cy - ly) / dist;
        line(lx + ux * 24, ly + uy * 24, cx - ux * R, cy - uy * R, '#F3EFE6', 6);
        line(lx + ux * 24, ly + uy * 24, cx - ux * R, cy - uy * R, '#141920', 2.5);
        c.save();
        c.strokeStyle = '#F3EFE6';
        c.lineWidth = 6;
        c.strokeRect(lx - 19, ly - 19, 38, 38);
        c.strokeStyle = '#141920';
        c.lineWidth = 2.5;
        c.strokeRect(lx - 19, ly - 19, 38, 38);
        c.restore();
        dot(lx, ly, 5, '#F3EFE6');
        dot(lx, ly, 3, '#141920');
      }
      dot(cx, cy, R + 11, '#141920');
      dot(cx, cy, R + 8, '#F3EFE6');
      dot(cx, cy, R + 2, '#141920');
      c.save();
      c.beginPath();
      c.arc(cx, cy, R, 0, Math.PI * 2);
      c.clip();
      map(cx - R, cy - R, R * 2, R * 2, pick.pt, 2.75);
      c.restore();
      rect(cx - 82, 40, 164, 40, '#F3EFE6', 8);
      rect(cx - 79, 43, 158, 34, '#141B24', 6);
      text(pick.tag, cx, 60, 23, '#F8FAFC', 142, 'center', 700);
      rect(685, 493, 478, 100, '#F3EFE6', 10);
      rect(688, 496, 472, 94, '#141B24', 8);
      for (let i = 0; i < 3; i++) {
        const st = stats[i],
          sx = 706 + i * 154;
        text(st.value, sx, 528, 32, '#FFFFFF', 140, 'left', 700);
        text(st.label, sx, 566, 22, '#9FB0C4', 140, 'left', 500);
      }
      rect(35, py - 3, 550, ph + 6, '#141920', 10);
      rect(38, py, 544, ph, '#F7F4EC', 8);
      const bar = people.length ? people.map((u) => u.color) : colors.slice(0, 5);
      const bw = 544 / Math.max(1, bar.length);
      for (let i = 0; i < bar.length; i++) rect(38 + i * bw, py, Math.ceil(bw) + 1, 7, bar[i]);
      mark(68, py + 38, 26);
      text(kicker, 96, py + 38, 25, '#334155', 256, 'left', 700);
      text(stat, 558, py + 38, 28, '#0F172A', 190, 'right', 700);
      wrap(title, 60, py + 102, 46, '#0F172A', 500, 48, 2, 700);
      text(detail, 60, py + 168, 26, '#475569', 500, 'left', 500);
      if (showRoster) {
        line(60, py + 190, 558, py + 190, '#D8D1C4', 1.5);
        const ry = py + 215,
          g0 = groups[0] || [],
          g1 = groups[1] || [];
        const rd = (x, y, col) => {
          dot(x, y, 9, '#141920');
          dot(x, y, 7, col);
        };
        if (people.length <= 4) {
          const sw = Math.floor(498 / people.length);
          for (let i = 0; i < people.length; i++) {
            const u = people[i],
              px = 60 + i * sw;
            rd(px + 9, ry, u.color);
            text(u.name, px + 24, ry, 25, '#0F172A', sw - 30, 'left', u.captain ? 700 : 500);
          }
        } else if (!ffa && g0.length && g1.length) {
          for (let s = 0; s < 2; s++) {
            const grp = s ? g1 : g0,
              bx = s ? 324 : 60;
            for (let j = 0; j < grp.length; j++) rd(bx + 8 + j * 16, ry, grp[j].color);
            const nx = bx + grp.length * 16 + 10;
            text(grp[0].name + (grp.length > 1 ? ' +' + (grp.length - 1) : ''), nx, ry, 24, '#0F172A', bx + 234 - nx, 'left', 700);
          }
          line(308, ry - 12, 308, ry + 12, '#C7BFB0', 2);
        } else {
          for (let i = 0; i < people.length; i++) rd(68 + i * 19, ry, people[i].color);
          const nx = 74 + people.length * 19;
          text(people[0].name + ', ' + people[1].name + ' +' + (people.length - 2), nx, ry, 24, '#0F172A', 558 - nx, 'left', 700);
        }
      }
    },
  },
  {
    name: 'Modular Grid',
    draw(p) {
      const { map, rect, dot, text, mark, title, kicker, stat, detail, people, groups, match, front, tank, city, stats, colors } = p;
      const lum = (h) => {
        const s = (h || '#2563EB').replace('#', ''),
          x = s.length === 3 ? s[0] + s[0] + s[1] + s[1] + s[2] + s[2] : s,
          n = parseInt(x, 16);
        return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
      };
      rect(0, 0, 1200, 630, '#E8E4DC');
      map(20, 20, 696, 374, front, 1.32, 16);
      rect(20, 408, 696, 202, '#131A26', 16);
      mark(58, 448, 28);
      text(kicker, 88, 448, 27, '#94A3B8', 340, 'left', 700);
      text(stat, 686, 448, 30, '#FFFFFF', 230, 'right', 700);
      text(title, 46, 514, 50, '#FFFFFF', 640, 'left', 700);
      text(detail, 46, 572, 27, '#A7B5C8', 640, 'left', 500);
      map(730, 20, 450, 268, match ? tank : city, 2.7, 16);
      const ac = (people[0] && people[0].color) || colors[0] || '#2563EB';
      const dk = lum(ac) > 0.56,
        fg = dk ? '#0F172A' : '#FFFFFF',
        sub = dk ? '#1E293B' : '#E2E8F0';
      const dup = people.length === 2 && people.some((u) => title.toLowerCase().includes(u.name.toLowerCase()));
      const g0 = groups[0] || [],
        g1 = groups[1] || [];
      if (people.length && !dup) {
        rect(730, 302, 450, 102, ac, 16);
        for (let i = 0; i < 3; i++) {
          const st = stats[i],
            sx = 750 + i * 144;
          text(st.value, sx, 338, 34, fg, 132, 'left', 700);
          text(st.label, sx, 378, 22, sub, 132, 'left', 500);
        }
        rect(730, 418, 450, 192, '#FFFFFF', 16);
        const rows = Math.max(1, g0.length, g1.length),
          rh = Math.min(46, Math.floor(172 / rows));
        const y0 = 418 + (192 - rows * rh) / 2 + rh / 2,
          cols = g1.length ? [g0, g1] : [g0];
        for (let s = 0; s < cols.length; s++) {
          const bx = s ? 964 : 750,
            mw = cols.length === 1 ? 384 : 174;
          for (let r = 0; r < cols[s].length; r++) {
            const u = cols[s][r],
              ry = y0 + r * rh;
            dot(bx + 8, ry, 8, '#0F172A');
            dot(bx + 8, ry, 6.5, u.color);
            text(u.name, bx + 23, ry, rows > 3 ? 25 : 30, '#0F172A', mw, 'left', u.captain ? 700 : 500);
          }
        }
      } else {
        rect(730, 302, 450, 146, ac, 16);
        text(stats[0].value, 758, 356, 56, fg, 394, 'left', 700);
        text(stats[0].label, 758, 412, 28, sub, 394, 'left', 500);
        for (let k = 0; k < 2; k++) {
          const st = stats[k + 1],
            tx = 730 + k * 232,
            dc = (people[k + 1] && people[k + 1].color) || colors[k + 1] || '#10B981';
          rect(tx, 462, 218, 148, '#FFFFFF', 16);
          dot(tx + 28, 488, 7, dc);
          text(st.value, tx + 22, 532, 42, '#0F172A', 174, 'left', 700);
          text(st.label, tx + 22, 578, 25, '#475569', 174, 'left', 500);
        }
      }
    },
  },
];
