const fableDesigns = [
  {
    name: 'Aerial map',
    draw(p) {
      const { map, rect, dot, line, text, wrap, mark } = p,
        D = '#0e1620',
        G = '#b8c4d0',
        L = [];
      if (p.match) {
        // Keep leader lines on their own half of the map. Use one position per army,
        // including shared 2v2 armies, and separate nearby labels vertically.
        rect(0, 0, 1200, 630, '#202d39');
        map(166, 0, 868, 530);
        const ordered = [...p.markers].sort((a, b) => a.at[0] - b.at[0]);
        const half = Math.ceil(ordered.length / 2);
        [ordered.slice(0, half), ordered.slice(half)].forEach((g, s) => {
          const a = [...g].sort((u, v) => u.at[1] - v.at[1]);
          let last = -24;
          a.forEach((q, i) => {
            const ty = Math.max(16, Math.min(514, q.at[1] * 530));
            const y = Math.max(last + 72, Math.min(482 - 72 * (a.length - 1 - i), ty));
            last = y;
            const tx = Math.max(198, Math.min(1002, 600 + ((q.at[0] - 0.5) * 530 * 1200) / 675));
            const w = Math.min(281, (s ? 1200 - tx : tx) - 27, Math.max(190, q.name.length * 17 + 62));
            L.push({ q, s, y, tx, ty, w });
          });
        });
        L.forEach((o) => {
          const e = o.s ? 1188 - o.w : 12 + o.w;
          line(e, o.y, o.tx, o.ty, D, 6);
          line(e, o.y, o.tx, o.ty, '#fff', 3);
          dot(o.tx, o.ty, 14, '#fff');
          dot(o.tx, o.ty, 10, o.q.color);
        });
        L.forEach((o) => {
          const x = o.s ? 1188 - o.w : 12;
          rect(x, o.y - 31, o.w, 62, D, 8);
          dot(x + 23, o.y, 11, o.q.color);
          text(o.q.name, x + 45, o.y, 33, '#fff', o.w - 55);
        });
        rect(0, 530, 1200, 100, D);
        mark(60, 580, 44);
        text(p.kicker, 104, 580, 42, '#fff', 320);
        text(p.detail, 640, 580, 28, G, 400, 'center', 500);
        text(p.stat, 1160, 580, 46, '#fff', 200, 'right');
      } else {
        map(0, 0, 1200, 630);
        rect(56, 270, 660, 310, D, 14);
        mark(104, 322, 44);
        text(p.kicker, 140, 322, 32, G, 540, 'left', 500);
        wrap(p.title, 92, 424, 70, '#fff', 590, 76, 2);
        text(p.detail, 92, 538, 28, G, 590, 'left', 500);
        rect(884, 50, 260, 80, D, 10);
        text(p.stat, 1014, 90, 40, '#fff', 228, 'center');
      }
    },
  },
  {
    name: 'Programme',
    draw(p) {
      const { map, rect, dot, line, text, wrap, mark } = p,
        K = '#16202a',
        G = '#5d6670';
      rect(0, 0, 1200, 630, '#f3eee2');
      map(60, 50, 320, 530, p.front, 1.55, 4);
      mark(458, 84, 40);
      text(p.kicker, 492, 84, 30, K, 400, 'left', 500);
      text(p.stat, 1140, 84, 44, K, 220, 'right');
      line(436, 126, 1140, 126, K, 3);
      wrap(p.title, 436, 214, 68, K, 704, 74, 2);
      if (p.people.length > 2)
        p.groups.forEach((g, s) => {
          const k = Math.min(70, 184 / Math.max(1, g.length - 1));
          g.forEach((q, i) => {
            const x = 450 + s * 360,
              y = 332 + i * k;
            dot(x, y, 14, K);
            dot(x, y, 10, q.color);
            text(q.name, x + 28, y, 32, K, 300, 'left', q.captain ? 700 : 500);
          });
        });
      else
        p.stats.forEach((s, i) => {
          const x = 436 + i * 240;
          text(s.value, x, 384, 56, K, 220);
          text(s.label, x, 440, 26, G, 220, 'left', 500);
        });
      line(436, 550, 1140, 550, K, 1);
      text(p.detail, 436, 588, 28, G, 704, 'left', 500);
    },
  },
  {
    name: 'Scoreboard',
    draw(p) {
      const { map, rect, line, text, mark } = p,
        W = '#fff',
        G = '#9aa7b4';
      rect(0, 0, 1200, 630, '#0f151c');
      text(p.kicker, 40, 56, 36, W, 380);
      mark(600, 56, 46);
      text(p.stat, 1160, 56, 42, W, 380, 'right');
      if (p.match) {
        map(410, 104, 380, 372, p.front, 1.6, 10);
        p.groups.forEach((g, s) => {
          const n = g.length,
            h = Math.min(96, 372 / n);
          g.forEach((q, i) => {
            const y = 290 - ((n - 1) * h) / 2 + i * h,
              x = s ? 830 : 40;
            rect(x, y - h / 2 + 5, 330, h - 10, '#1b2530', 6);
            rect(s ? 1150 : 40, y - h / 2 + 5, 10, h - 10, q.color, 3);
            text(q.name, s ? 1132 : 68, y, n > 3 ? 32 : 40, W, 280, s ? 'right' : 'left');
          });
        });
      } else {
        text(p.title, 600, 128, 64, W, 1100, 'center');
        map(40, 184, 1120, 278, p.front, 1.45, 12);
      }
      text(p.detail, 600, 502, 26, G, 1000, 'center', 500);
      line(40, 532, 1160, 532, '#2a3644', 2);
      p.stats.forEach((s, i) => {
        const x = 205 + i * 395;
        text(s.value, x, 568, 44, W, 340, 'center');
        text(s.label, x, 606, 24, G, 340, 'center', 500);
      });
    },
  },
  {
    name: 'Triptych',
    draw(p) {
      const { map, rect, dot, line, text, mark } = p,
        K = '#141c25',
        G = '#5f6975';
      rect(0, 0, 1200, 630, '#fff');
      [p.front, p.tank, p.city].forEach((f, i) => {
        const x = 24 + i * 388,
          s = p.stats[i];
        map(x, 24, 376, 372, f, 2.4, 10);
        text(s.value, x + 4, 446, 54, K, 368);
        text(s.label, x + 4, 496, 26, G, 368, 'left', 500);
      });
      line(24, 534, 1176, 534, K, 2);
      p.people.forEach((q, i) => {
        dot(1162 - i * 32, 534, 13, K);
        dot(1162 - i * 32, 534, 9, q.color);
      });
      mark(50, 584, 40);
      text(p.title, 86, 584, 40, K, 640);
      text(p.kicker + ' · ' + p.stat, 1176, 584, 32, G, 400, 'right', 500);
    },
  },
  {
    name: 'Big circle',
    draw(p) {
      const { c, map, rect, dot, text, wrap, mark } = p,
        K = '#141c25';
      rect(0, 0, 1200, 630, '#ffcf33');
      dot(884, 315, 294, K);
      c.save();
      c.beginPath();
      c.arc(884, 315, 284, 0, 7);
      c.clip();
      map(600, 31, 568, 568, p.front, 1.48);
      c.restore();
      mark(70, 74, 46);
      text(p.kicker, 106, 74, 34, K, 440);
      wrap(p.title, 48, 236, 74, K, 510, 80, 3);
      text(p.stat, 48, 432, 72, K, 510);
      text(p.detail, 48, 496, 28, K, 510, 'left', 500);
      let x = 64;
      (p.match ? p.groups : [p.colors.map((k) => ({ color: k })), []]).forEach((g) => {
        g.forEach((q) => {
          dot(x, 570, 17, K);
          dot(x, 570, 12, q.color);
          x += 42;
        });
        x += 28;
      });
    },
  },
];
