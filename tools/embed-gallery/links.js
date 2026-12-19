// Three Claude Fable 5.2 compositions per route, adapted to the local gallery fixtures.
// Name, label, headline, supporting line, highlight, terrain zoom.
const linkArt = {
  board: [
    ['Facing ridges', '4v4 or 5v5', 'Drafting board', 'Choose captains and pick teams', '#ffb938', 1.5],
    ['Captain pick', 'Drafting', 'Build your teams', 'Choose captains and draft 4v4 or 5v5', '#5cc8ff', 1.6],
    ['Draft table', '4v4 or 5v5', 'Draft teams', 'Choose captains and pick teams', '#5cc8ff', 1.6],
  ],
  leaderboard: [
    ['Summit climb', 'Top 100', 'Leaderboard', 'Ranked by Elo and World victories', '#ffd24a', 1.8],
    ['Ranked ladder', 'Leaderboard', 'Top 100 players', 'Ranked by Elo and World victories', '#ffc247', 1.3],
    ['Ranked summit', 'Leaderboard', 'Top 100', 'Elo and World victories', '#ffc247', 1.8],
  ],
  home: [
    ['Open coast', 'Watch and share', 'War of Dots Replays', 'Browse tournaments or open a recording', '#5cc8ff', 1],
    ['Battle reel', 'War of Dots', 'Replays and tournaments', 'Watch shared games or open a recording', '#6fd3ff', 1.2],
    ['Front overview', 'War of Dots', 'Replays', 'Shared games and tournaments', '#5cc8ff', 1.1],
  ],
  tournament: [
    ['Bracket delta', 'Bracket', "Girth's Tournament #3", 'Sep 5 – Oct 19 · 71 matches', '#ffb938', 1.3],
    ['Bracket tree', 'Bracket', "Girth's Tournament #3", '71 matches · Sep 5 – Oct 19', '#ffb347', 1.4],
    ['Bracket field', 'Tournament bracket', 'Girth’s Tournament #3', 'Sep 5 – Oct 19 · 71 matches', '#ffc247', 1.4],
  ],
  archive: [
    ['Island shelves', 'Replay archive', "Girth's Tournament #3", '160 replays from 71 matches', '#7fe0c3', 1.1],
    ['Map shelf', 'Archive', 'Watch the tournament', "160 replays from Girth's Tournament #3", '#8fe3c0', 1.1],
    ['Replay shelf', 'Tournament archive', '160 replays', 'Girth’s Tournament #3 · 71 matches', '#7fe0c3', 1.2],
  ],
  score: [
    ['Mountain pass', 'Round 1, match 3', 'Tuesday vs cornix1646', 'Girth’s Tournament #3 · No recording', '#ff7a66', 2],
    ['River standoff', 'Round 1 match 3', 'Tuesday vs cornix1646', 'Girth’s Tournament #3 · No recording', '#ff7a6b', 2],
    ['Opening standoff', 'Round 1, match 3', 'Tuesday vs cornix1646', 'Girth’s Tournament #3 · No recording', '#ff7f6b', 1.7],
  ],
  invite: [
    ['Open gate', 'Room invite', 'Join room 1234', 'War of Dots multiplayer', '#8fe36b', 2.2],
    ['Fortress', 'Multiplayer room', 'Join room 1234', 'You’re invited to a War of Dots game', '#7fe08a', 1.8],
    ['Open gate', 'Multiplayer room', '1234', 'Join this room', '#5cc8ff', 2],
  ],
  lobby: [
    ['Bridge clash', 'Multiplayer', 'Play War of Dots', 'Start from a replay', '#5cc8ff', 2.4],
    ['Starting lines', 'Multiplayer', 'Play War of Dots', 'Start a room from a replay', '#5cc8ff', 1.5],
    ['Muster ground', 'Multiplayer', 'Play', 'Start a War of Dots room from a replay', '#7fe0c3', 1.5],
  ],
  experiment: [
    ['Terrain patchwork', 'Custom game', 'Experiment mode', 'Choose a map and create a room', '#c79bff', 1.4],
    ['Map swatches', 'Experiment mode', 'Pick a map and play', 'Choose terrain and create a room', '#c79bff', 1.3],
    ['Test terrain', 'Experiment mode', 'Choose a map', 'Create your own room', '#c9a2ff', 1.3],
  ],
  resume: [
    ['Paused march', 'Multiplayer', 'Continue replay', 'Opens in the original browser', '#ffb938', 2.1],
    ['Waypoint', 'Continue replay', 'Resume play', 'Use the browser you started in', '#4fe0d0', 2.2],
    ['Paused advance', 'Playable replay', 'Continue', 'Resume in the original browser', '#ffc247', 1.9],
  ],
  external: [
    ['Sea crossing', 'External link', 'Open a replay', 'Recording loads from another site', '#4fd6e8', 1.6],
    ['Bridge crossing', 'External replay', 'Open a linked replay', 'Loads the recording from another site', '#ff9a4d', 1.7],
    ['Incoming road', 'External link', 'Open replay', 'Loads a recording hosted elsewhere', '#5cc8ff', 1.4],
  ],
  local: [
    ['Lone island', 'This device', 'Local replay', 'Opens only in the browser that saved it', '#ffd98a', 2.6],
    ['Island post', 'Local replay', 'Saved on this device', 'Open in the browser that saved it', '#ffd966', 2.4],
    ['Home base', 'Saved on device', 'Local replay', 'Needs the browser it was saved in', '#7fe0c3', 2.2],
  ],
  legacy: [
    ['Old road', 'Older link', 'Drafting board', 'Choose captains and draft teams', '#f2a65a', 1.7],
    ['Old signpost', 'Older link', 'Go to the drafting board', 'Open the current draft from an old link', '#9db8ff', 1.9],
    ['Old route', 'Older link', 'Drafting', 'Choose captains and draft teams', '#ffb38a', 1.6],
  ],
  missing: [
    ['Empty field', 'Not found', 'Replay unavailable', 'Check the link or browse other replays', '#ff8f7a', 1.9],
    ['Empty clearing', 'Link problem', 'Replay unavailable', 'Check the link or browse other replays', '#ffb057', 2.6],
    ['Lost signal', 'Replay link', 'Unavailable', 'Check the link or browse other replays', '#ff7f6b', 2.4],
  ],
};

function drawLink(p, data, kind, variant, f) {
  const { c, map, rect, dot, text, line } = p;
  const [, tag, title, sub, accent, zoom] = linkArt[kind][variant];
  const ink = '#0b1526',
    white = '#ffffff',
    blue = '#60b6ff',
    red = '#ff786f',
    gold = '#ffc247';
  const pos = (i) => (f.centers[i] ? [f.centers[i][0] / 1200, f.centers[i][1] / 675] : data.front);
  const focus = ['invite', 'local', 'legacy', 'archive'].includes(kind)
    ? data.city
    : ['board', 'score', 'lobby', 'resume'].includes(kind)
      ? data.front
      : [0.5, 0.5];
  function measure(s, size) {
    c.font = '700 ' + size + 'px Inter, sans-serif';
    c.letterSpacing = -size * 0.025 + 'px';
    return c.measureText(s).width;
  }
  function label(s, x, y, size, color, w, align = 'left', weight = 700) {
    c.save();
    c.shadowColor = '#050910b0';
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
  function tile(x, y, w, h, focus, z = 2.5) {
    rect(x - 8, y - 8, w + 16, h + 16, ink, 18);
    map(x, y, w, h, focus, z, 12);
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
  function illustration() {
    // Draw at local coordinates on the right side of the image.
    c.save();
    c.translate(902, 316);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    switch (kind) {
      case 'board':
        for (const s of [-1, 1]) {
          const color = s === 1 ? red : blue;
          ring(s * 116, -59, 81, color, 6);
          disk(s * 116, -59, 63, color);
          crown(s * 116, -58);
          for (let j = 0; j < 4; j++) disk(s * (35 + j * 56), 95, 21, j < 2 ? '#e0e9f3' : color);
        }
        break;
      case 'leaderboard':
        rect(-220, -182, 440, 363, ink + 'd9', 24);
        for (let j = 0; j < 4; j++) {
          const y = -121 + j * 80,
            color = [gold, blue, red, '#b2c5df'][j];
          disk(-162, y, 25, color);
          text(String(j + 1), -162, y, 33, ink, 39, 'center');
          rect(-108, y - 13, 279 - j * 40, 26, color, 10);
        }
        break;
      case 'home':
        c.rotate(0.16);
        rect(-158, -410, 316, 820, ink);
        for (let i = -1; i <= 1; i++) map(-122, i * 198 - 91, 244, 182, [data.city, data.front, data.tank][i + 1], 2.4, 5);
        for (let i = -11; i <= 11; i++) for (const x of [-149, 131]) rect(x, i * 36, 18, 21, '#bccbdf', 3);
        c.rotate(-0.16);
        dot(0, 0, 61, ink + 'dd');
        shape(
          [
            [-16, -34],
            [34, 0],
            [-16, 34],
          ],
          white,
        );
        break;
      case 'tournament':
        for (const s of [-1, 1]) {
          const y = s * 103;
          for (const dy of [-55, 55]) line(-167, y + dy, -61, y + dy, accent, 10);
          line(-61, y - 55, -61, y + 55, accent, 10);
          line(-61, y, 70, y, accent, 10);
          disk(-167, y - 55, 28, s < 0 ? blue : '#c797ff');
          disk(-167, y + 55, 28, s < 0 ? red : '#63dca6');
          disk(-61, y, 17, ink);
        }
        line(70, -103, 70, 103, accent, 10);
        line(70, 0, 170, 0, accent, 10);
        disk(156, 0, 50, ink);
        ring(156, 0, 43, accent, 6);
        break;
      case 'archive':
      case 'experiment':
        for (let i = 0; i < 3; i++) {
          c.save();
          if (kind === 'archive') {
            c.translate(20 - i * 25, -62 + i * 70);
            c.rotate(i === 2 ? -0.1 : 0.05);
          } else {
            c.translate((i - 1) * 99, i === 1 ? -32 : 38);
            c.rotate((i - 1) * 0.25);
          }
          const w = kind === 'archive' ? 350 : 205,
            h = kind === 'archive' ? 204 : 275;
          tile(-w / 2, -h / 2, w, h, [data.front, data.city, data.tank][i], i === 2 ? 1.6 : 2.9);
          c.restore();
        }
        if (kind === 'experiment') {
          ring(0, -47, 44, ink, 7);
          disk(0, -47, 28, accent);
        } else {
          dot(-30, 76, 46, ink + 'df');
          shape(
            [
              [-42, 51],
              [-42, 101],
              [-4, 76],
            ],
            white,
          );
        }
        break;
      case 'score':
        for (const [s, col] of [
          [-1, blue],
          [1, red],
        ]) {
          disk(133 * s, 0, 79, col);
          ring(133 * s, 0, 93, col, 5);
        }
        label('vs', 0, 0, 50, white, 70, 'center');
        break;
      case 'invite':
        dot(0, -26, 155, ink + 'ad');
        ring(0, -26, 154, '#f6eac9', 21, [], 2, 2 * Math.PI + 1.14);
        for (let j = 0; j < 7; j++) {
          const a = 2.05 + j * 0.88;
          rect(154 * Math.cos(a) - 17, 154 * Math.sin(a) - 43, 34, 34, '#ffeeba', 5);
        }
        disk(-54, -36, 31, blue);
        disk(54, -36, 31, red);
        disk(0, 181, 30, accent);
        line(0, 122, 0, 69, accent, 10);
        shape(
          [
            [-23, 79],
            [0, 48],
            [23, 79],
          ],
          accent,
        );
        break;
      case 'lobby':
      case 'external':
        c.rotate(-0.28);
        line(0, -408, 0, 408, '#123454', 109);
        line(0, -408, 0, 408, '#319bdd', 83);
        if (kind === 'external') {
          rect(-132, -62, 264, 124, ink, 8);
          for (let x = -118; x < 128; x += 25) rect(x - 5, -52, 21, 104, '#eac790', 3);
          for (let x = -197; x < 146; x += 57) disk(x, 0, 19, accent);
        } else {
          for (const s of [-1, 1]) {
            const color = s < 0 ? blue : red;
            for (let k = -2; k <= 2; k++) for (let j = 0; j < 2; j++) disk(s * (126 + j * 57), k * 64, 22, color);
            line(s * 99, 0, s * 37, 0, white, 10);
            shape(
              [
                [s * 41, -19],
                [s * 41, 19],
                [s * 12, 0],
              ],
              white,
            );
          }
        }
        break;
      case 'resume':
        for (let j = -7; j <= 7; j++) {
          const x = j * 32,
            y = Math.sin(j * 0.5) * 76 - j * 19;
          if (j === 0) continue;
          if (j < 0) disk(x, y, 9, accent);
          else ring(x, y, 9, white, 4);
        }
        ring(0, 0, 59, accent, 6);
        disk(0, 0, 42, accent);
        shape(
          [
            [-10, -20],
            [21, 0],
            [-10, 20],
          ],
          ink,
        );
        break;
      case 'local':
        ring(0, 0, 171, '#337bad', 33);
        c.save();
        c.beginPath();
        c.arc(0, 0, 165, 0, Math.PI * 2);
        c.clip();
        map(-165, -165, 330, 330, data.city, 3.4);
        c.restore();
        ring(0, 0, 166, '#9ad4ff', 6);
        disk(0, 0, 52, gold);
        crown(0, 0);
        break;
      case 'legacy':
        rect(-19, -150, 38, 333, '#664428', 8);
        rect(-14, -149, 16, 323, '#ae7b42', 5);
        for (const s of [-1, 1]) {
          c.save();
          c.translate(0, s * 58);
          c.scale(s, 1);
          shape(
            [
              [-158, -48],
              [136, -48],
              [193, 0],
              [136, 48],
              [-158, 48],
            ],
            s < 0 ? blue : red,
          );
          for (let i = 0; i < 4; i++) disk(-86 + i * 62, 0, 20, white);
          c.restore();
        }
        break;
      case 'missing':
        ring(0, 0, 143, '#ffffffc4', 9, [21, 22]);
        label('?', 0, -4, 182, white, 152, 'center');
        disk(-120, 112, 31, accent);
        break;
    }
    c.restore();
  }
  if (variant === 0) {
    map(0, 0, 1200, 630, focus, zoom);
    shadow(0, 630, 0, 260, [
      [0, '#081120f7'],
      [0.42, '#081120b0'],
      [1, '#08112000'],
    ]);
    shadow(0, 0, 0, 140, [
      [0, '#08112080'],
      [1, '#08112000'],
    ]);
    const chip = measure(tag, 42) + 50;
    rect(46, 38, chip, 72, accent, 13);
    text(tag, 46 + chip / 2, 74, 42, ink, chip - 30, 'center');
    if (kind === 'missing') ring(610, 244, 79, white, 8, [18, 22]);
    if (kind === 'board') {
      for (const s of [-1, 1]) {
        const x = 600 + s * 157;
        disk(x, 248, 46, s < 0 ? blue : red);
        crown(x, 248);
      }
    }
    label(title, 46, 457, 103, white, 1108);
    label(sub, 48, 556, 46, '#ecf4ff', 1104, 'left', 500);
  } else if (variant === 1) {
    map(0, 0, 1200, 630, focus, zoom);
    shadow(0, 0, 1200, 0, [
      [0, '#071322fa'],
      [0.39, '#071322eb'],
      [0.67, '#07132296'],
      [1, '#0713225a'],
    ]);
    illustration();
    const head = kind === 'score' ? 'Tuesday vs\ncornix1646' : title;
    const parts = head.includes('\n')
      ? head.split('\n')
      : head.startsWith('Play War')
        ? ['Play', 'War of Dots']
        : head.startsWith('War of Dots')
          ? ['War of Dots', 'Replays']
          : split(head, 93, 598);
    const top = parts.length === 1 ? 180 : 125;
    label(tag.toUpperCase(), 52, top, 38, accent, 555);
    const size = Math.min(...parts.map((s) => Math.min(92, (92 * 561) / measure(s, 92))));
    const step = size * 1.08;
    const base = top + 47 + step / 2;
    parts.forEach((s, i) => label(s, 49, base + i * step, size, white, 570));
    const bottom = base + (parts.length - 0.5) * step + 51;
    split(sub, 43, 565).forEach((s, i) => label(s, 52, bottom + i * 53, 43, '#e2ebfa', 565, 'left', 500));
  } else {
    rect(0, 0, 1200, 630, ink);
    const height = 382;
    const left = ['board', 'score', 'lobby'].includes(kind) ? pos(0) : data.city;
    const right = ['board', 'score', 'lobby'].includes(kind) ? pos(1) : data.tank;
    const crops = [left, focus, right];
    const base = 111;
    for (let i = 0; i < 3; i++) {
      const x = [0, 345, 855][i],
        w = i === 1 ? 510 : 345;
      c.save();
      c.beginPath();
      c.moveTo(i === 0 ? 0 : x + 36, base);
      c.lineTo(x + w + 36, base);
      c.lineTo(i === 2 ? 1200 : x + w - 36, base + height);
      c.lineTo(x - 36, base + height);
      c.closePath();
      c.clip();
      map(x - 36, base, w + 72, height, crops[i], zoom * (i === 1 ? 1 : 1.45));
      c.restore();
    }
    for (const x of [345, 855]) line(x + 36, base, x - 36, base + height, ink, 10);
    const wash = c.createRadialGradient(600, 305, 50, 600, 305, 605);
    wash.addColorStop(0, '#06111ede');
    wash.addColorStop(0.55, '#06111e9e');
    wash.addColorStop(1, '#06111e30');
    rect(0, base, 1200, height, wash);
    label(tag, 600, 57, 49, accent, 1090, 'center');
    label(title, 600, 298, kind === 'invite' ? 233 : 153, white, 1080, 'center');
    label(sub, 600, 559, 48, white, 1100, 'center', 500);
  }

  // Prefer a balanced two-line break to squeezing a last word against the illustration.
  function split(s, size, limit) {
    if (measure(s, size) <= limit) return [s];
    const tokens = s.split(' ');
    if (tokens.length === 1) return [s];
    return tokens
      .slice(1)
      .map((_, i) => [tokens.slice(0, i + 1).join(' '), tokens.slice(i + 1).join(' ')])
      .sort((a, b) => Math.max(...a.map((v) => measure(v, size))) - Math.max(...b.map((v) => measure(v, size))))[0];
  }
}
