const opusDesigns = [
  {
    name: 'Broadcast',
    draw(p) {
      const { map, rect, dot, text, mark, title, kicker, stat, detail, groups, ffa, match, people } = p;
      const B = '#2456d8',
        R = '#d83a3a',
        y = 500,
        h = 90,
        m = y + h / 2,
        d = detail || kicker;
      map(0, 0, 1200, 630, p.front, 1.3);
      rect(40, 36, Math.min(780, 134 + d.length * 17), 64, 'rgba(10,16,28,.84)', 12);
      mark(78, 68, 30);
      text(d, 108, 68, 32, '#fff', Math.min(645, 54 + d.length * 17), 'left', 500);
      rect(40, y, 1120, h, '#0c1220', 16);
      if (match && !ffa) {
        const L = (g) => (g[0] ? g[0].name + (g.length > 1 ? ' +' + (g.length - 1) : '') : '');
        rect(40, y, 440, h, B, 16);
        rect(400, y, 80, h, B);
        rect(720, y, 440, h, R, 16);
        rect(720, y, 80, h, R);
        text(L(groups[0]), 72, m, 40, '#fff', 390);
        text(L(groups[1]), 1128, m, 40, '#fff', 390, 'right');
        text(stat, 600, y + 34, 44, '#fff', 220, 'center');
        text(kicker, 600, y + 70, 24, '#9fb0c8', 220, 'center', 500);
      } else if (ffa) {
        text(kicker, 72, m, 36, '#fff', 220);
        people.forEach((q, i) => {
          dot(320 + i * 62, m, 22, '#fff');
          dot(320 + i * 62, m, 18, q.color);
        });
        text(stat, 1128, m, 40, '#fff', 190, 'right');
      } else {
        rect(40, y, 18, h, B, 8);
        rect(1142, y, 18, h, R, 8);
        text(title, 84, m, 44, '#fff', 700);
        text(stat, 1116, m, 34, '#9fb0c8', 300, 'right', 500);
      }
    },
  },
  {
    name: 'Stat Sheet',
    draw(p) {
      const { map, rect, dot, text, wrap, mark, title, kicker, stat, detail, people, stats } = p;
      const K = ['#3d7bff', '#ff5a4e', '#2fd07a'];
      rect(0, 0, 1200, 630, '#0f1723');
      map(740, 30, 430, 570, p.city, 2.2, 20);
      const n = people.length;
      if (n) {
        const s = 398 / n;
        rect(756, 526, 398, 58, 'rgba(10,16,28,.86)', 12);
        people.forEach((q, i) => dot(756 + s * (i + 0.5), 555, Math.min(18, s / 2 - 5), q.color));
      }
      mark(60, 62, 28);
      text(kicker, 88, 62, 30, '#7fb4ff', 300, 'left', 500);
      text(stat, 690, 62, 30, '#fff', 290, 'right');
      wrap(title, 40, 150, 60, '#fff', 650, 66, 2);
      text(detail, 40, 240, 30, '#9aa8bb', 650, 'left', 500);
      const S = stats.filter((s) => s.value != stat).slice(0, 3),
        v = (s) => parseFloat(s.value.replace(/,/g, '')),
        num = S.length && S.every((s) => /^\d[\d,.]*$/.test(s.value)),
        mx = num ? Math.max(...S.map(v)) : 0;
      S.forEach((s, i) => {
        const y = 330 + i * 95;
        text(s.value, 40, y, 44, '#fff', 300);
        text(s.label, 690, y, 30, '#9aa8bb', 340, 'right', 500);
        if (num) {
          rect(40, y + 36, 650, 12, '#223044', 6);
          if (v(s) > 0) rect(40, y + 36, (650 * v(s)) / mx, 12, K[i], 6);
        } else rect(40, y + 36, 64, 6, K[i], 3);
      });
    },
  },
  {
    name: 'Field Notes',
    draw(p) {
      const { c, map, rect, dot, line, text, wrap, title, kicker, stat, detail, people, groups, stats, colors } = p;
      const ink = '#1f2a36';
      rect(0, 0, 1200, 630, '#f2ecdc');
      for (let y = 110; y < 630; y += 70) line(650, y, 1170, y, '#e2d8c2', 2);
      c.save();
      c.translate(330, 320);
      c.rotate(-0.045);
      rect(-270, -230, 560, 470, 'rgba(60,40,20,.18)', 6);
      rect(-280, -240, 560, 470, '#fff', 6);
      map(-256, -216, 512, 370, p.front, 2, 3);
      text(detail || kicker, -256, 190, 28, '#3a3428', 512, 'left', 500);
      c.restore();
      c.save();
      c.translate(330, 82);
      c.rotate(0.06);
      rect(-95, -26, 190, 52, 'rgba(255,212,84,.92)', 4);
      text(stat, 0, 0, 32, '#3a2e10', 165, 'center');
      c.restore();
      text(kicker, 662, 70, 30, '#d0452f', 480);
      wrap(title, 662, 165, 54, ink, 500, 60, 2);
      const S = stats.filter((s) => s.value != stat).slice(0, 3),
        g = people.length ? 82 : 95;
      S.forEach((s, i) => {
        const y = 300 + i * g;
        dot(674, y, 9, colors[i * 3]);
        text(s.value, 698, y, 38, ink, 200);
        text(s.label, 1160, y, 30, '#6b6250', 255, 'right', 500);
      });
      let x = 674;
      groups.forEach((G) => {
        G.forEach((q) => {
          dot(x, 566, 16, ink);
          dot(x, 566, 13, q.color);
          x += 36;
        });
        if (G.length) x += 26;
      });
    },
  },
  {
    name: 'Dot Mosaic',
    draw(p) {
      const { c, map, rect, dot, text, wrap, mark, title, kicker, stat, detail, people, groups, colors } = p;
      rect(0, 0, 1200, 630, '#10283a');
      const P = [
          [700, 150],
          [900, 150],
          [1100, 150],
          [800, 315],
          [1000, 315],
          [700, 480],
          [900, 480],
          [1100, 480],
        ],
        F = [p.front, p.tank, p.city, ...people.map((q) => q.at)],
        T = [groups[0][0], groups[1][0], groups[0][1]];
      let k = 0,
        j = 0;
      P.forEach(([x, y], i) => {
        if (i % 3 == 1) {
          const q = T[j] || (people.length ? people[j % people.length] : null);
          dot(x, y, 84, '#fff');
          dot(x, y, 76, q ? q.color : colors[j * 3]);
          j++;
        } else {
          c.save();
          c.beginPath();
          c.arc(x, y, 88, 0, 7);
          c.clip();
          map(x - 88, y - 88, 176, 176, F[k++ % F.length], 2.6);
          c.restore();
        }
      });
      mark(64, 64, 30);
      text(kicker, 98, 64, 32, '#8fd3ff', 440, 'left', 500);
      wrap(title, 48, 225, 72, '#fff', 520, 78, 3);
      wrap(detail, 48, 420, 32, '#b8c7d6', 520, 40, 2, 500);
      text(stat, 48, 540, 60, '#ffd166', 500);
    },
  },
  {
    name: 'Matchday',
    draw(p) {
      const { map, rect, dot, line, text, wrap, mark, title, kicker, stat, detail, groups, people, stats } = p;
      const O = '#ff6a3d',
        N = '#1b2a4a',
        X = 830;
      rect(0, 0, 1200, 630, O);
      rect(40, 40, 1120, 550, '#fff7e6', 26);
      dot(X, 40, 22, O);
      dot(X, 590, 22, O);
      for (let y = 78; y < 556; y += 24) rect(X - 2, y, 4, 12, '#e6d6b8', 2);
      map(72, 72, 726, 230, p.tank, 2.2, 16);
      text(kicker, 74, 340, 28, '#e0522a', 700);
      wrap(title, 74, 415, 56, N, 720, 62, 2);
      let x = 92;
      groups.forEach((G) => {
        G.forEach((q) => {
          dot(x, 530, 15, q.color);
          x += 34;
        });
        if (G.length) x += 18;
      });
      text(detail, people.length ? x + 6 : 74, 530, 30, '#6b5d48', 798 - (people.length ? x + 6 : 74), 'left', 500);
      mark(990, 100, 34);
      text(stat, 990, 190, 60, N, 260, 'center');
      line(870, 245, 1110, 245, '#e6d6b8', 2);
      stats
        .filter((s) => s.value != stat)
        .slice(0, 3)
        .forEach((s, i) => {
          const y = 300 + i * 90;
          text(s.value, 990, y, 40, N, 260, 'center');
          text(s.label, 990, y + 34, 26, '#9a876a', 260, 'center', 500);
        });
    },
  },
];
