// All three sets draw the same opening position, with the game's original colours.
window.conceptArt = (() => {
  const fields = new Map(),
    cache = new Map();
  const fonts = Promise.all([500, 700].map((w) => document.fonts.load(w + ' 48px Inter')));
  const { colors } = galleryData;
  const unit = ([x, y]) => [x / 1200, y / 675];
  const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
  async function field(key) {
    const img = new Image();
    img.src = ['yellow_sea.png', 'vietnam.png'].includes(key) ? key : galleryData.fields[key];
    await img.decode();
    return img;
  }
  // For general pages, use the relevant actions or published page facts.
  // No unit counts are attributed to a page with an illustrative map.
  function pageFacts(item) {
    switch (item.type) {
      case 'board':
        return [
          ['4v4', '8 players'],
          ['5v5', '10 players'],
          ['Review', 'Past matches'],
        ];
      case 'leaderboard':
        return [
          ['100', 'Top players'],
          ['Elo', 'Rating'],
          ['World', 'Victories'],
        ];
      case 'home':
        return [
          ['Watch', 'Replays'],
          ['Browse', 'Tournaments'],
          ['Open', 'Replay file'],
        ];
      case 'archive':
      case 'tournament':
        return [
          ['71', 'Matches'],
          ['160', 'Replays'],
          ['Sep–Oct', 'Tournament'],
        ];
      case 'invite':
        return [
          ['1234', 'Room'],
          ['Blue', 'First side'],
          ['Red', 'Second side'],
        ];
      case 'score':
        return [
          [item.meta.title.split(' ')[0], 'Winner'],
          [item.meta.title.split(' ')[1], 'Score'],
          [item.meta.short, 'Stage'],
        ];
      case 'play':
        if (item.path.includes('experiment'))
          return [
            ['Create', 'Room'],
            ['Choose', 'Map'],
            ['Set up', 'Match'],
          ];
        return [
          ['Open', 'Replay'],
          ['Choose', 'Side'],
          ['Play', 'Multiplayer'],
        ];
      case 'local':
        return [
          ['Local', 'Recording'],
          ['Saved', 'In browser'],
          ['Private', 'This device'],
        ];
      case 'legacy':
        return [
          ['Open', 'Old link'],
          ['Choose', 'Captains'],
          ['Draft', 'Teams'],
        ];
      case 'missing':
        return [
          ['Check', 'Address'],
          ['Ask for', 'New link'],
          ['Browse', 'Replays'],
        ];
      default:
        return [
          ['Open', 'Link'],
          ['Load', 'Recording'],
          ['Watch', 'Replay'],
        ];
    }
  }
  function content(item, f) {
    const { game, row, meta } = item;
    const players = game ? game.players : (row?.players || f.players || []).map((name, side) => ({ name, side }));
    function person(p, name = p.name) {
      return { name, color: colors[p.side], side: p.side, captain: !!p.captain, at: unit(f.centers[p.side] || f.front) };
    }
    const markers = players.map((p) => person(p));
    const people = players.flatMap((p) => p.name.split(' & ').map((n) => person(p, n)));
    const groups = meta.teams
      ? meta.teams.map((team) => team.map((n) => people.find((p) => p.name === n)))
      : [people.slice(0, Math.ceil(people.length / 2)), people.slice(Math.ceil(people.length / 2))];
    const match = people.length > 0;
    const stats = match
      ? [
          [f.units, 'Units'],
          [f.tanks, 'Tanks'],
          [f.cities, 'Cities'],
        ]
      : pageFacts(item);
    const kicker =
      meta.heading ||
      {
        board: 'Team selection',
        home: 'Replay player',
        leaderboard: 'Rankings',
        invite: 'Multiplayer',
        game: 'Tournament',
        score: 'Match result',
        tournament: 'Tournament',
        archive: 'Replay archive',
        play: 'Multiplayer',
        local: 'Saved game',
        external: 'Replay link',
        missing: 'Link error',
        legacy: 'Older link',
      }[item.type];
    const detail = game
      ? meta.detail.split(' · ').slice(1).join(' · ')
      : row
        ? row.version
          ? 'v' + row.version
          : 'Sample replay'
        : meta.detail === meta.short
          ? 'Pick captains and draft teams'
          : meta.detail;
    return {
      title: meta.title,
      kicker,
      stat: meta.short,
      detail,
      people,
      groups,
      markers,
      match,
      ffa: !!meta.names,
      colors,
      front: unit(f.front),
      tank: unit(f.tank),
      city: unit(f.city),
      stats: stats.map(([v, label]) => ({ value: String(v), label })),
    };
  }
  function painter(c, image) {
    function rect(x, y, w, h, color, r = 0) {
      c.fillStyle = color;
      c.beginPath();
      c.roundRect(x, y, w, h, r);
      c.fill();
    }
    function dot(x, y, r, color) {
      c.fillStyle = color;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
    function line(x, y, tx, ty, color, w = 2) {
      c.strokeStyle = color;
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(tx, ty);
      c.stroke();
    }
    function mark(x, y, s) {
      dot(x - s * 0.18, y + s * 0.1, s * 0.32, '#61adff');
      dot(x + s * 0.28, y - s * 0.19, s * 0.215, '#ff655f');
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
      c.font = weight + ' ' + size + 'px Inter, sans-serif';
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
    function wrap(str, x, y, size, color, maxWidth, lineHeight, maxLines = 2, weight = 700) {
      let lines,
        actual = size;
      do {
        font(actual, weight);
        lines = [];
        for (const word of String(str).split(' ')) {
          if (!lines.length || c.measureText(lines.at(-1) + ' ' + word).width > maxWidth) lines.push(word);
          else lines[lines.length - 1] += ' ' + word;
        }
        if (lines.length <= maxLines) break;
        actual *= 0.94;
      } while (actual > 26);
      if (lines.length > maxLines) lines.push(lines.splice(maxLines - 1).join(' '));
      const dy = (lineHeight * actual) / size;
      lines.forEach((l, i) => text(l, x, y + (i - (lines.length - 1) / 2) * dy, actual, color, maxWidth, 'left', weight));
    }
    return { c, map, rect, dot, line, mark, text, wrap };
  }
  async function render(item, variant, thumb) {
    const key = item.game?.id || item.art;
    const terrainOnly = item.linkKind === 'missing' || item.linkKind === 'experiment';
    const asset = terrainOnly ? key + '.png' : key;
    if (!fields.has(asset)) fields.set(asset, field(asset));
    const image = await fields.get(asset);
    await fonts;
    const canvas = document.createElement('canvas');
    canvas.width = thumb ? 400 : 1200;
    canvas.height = thumb ? 210 : 630;
    const c = canvas.getContext('2d');
    c.imageSmoothingQuality = 'high';
    if (thumb) c.scale(1 / 3, 1 / 3);
    const p = painter(c, image);
    const data = content(item, galleryData.formations[key]);
    if (item.matchMap && !previousRound) drawSet(p, data, item, openings[key], variant);
    else if (item.matchMap) drawMatch(p, data, item, openings[key], variant);
    else if (item.concepts) drawLink(p, data, item.linkKind, variant, galleryData.formations[key]);
    else designs[variant].draw({ ...p, ...data });
    return canvas.toDataURL('image/png');
  }
  return (item, variant = item.variant, thumb = false) => {
    const key = item.path + '|' + variant + '|' + thumb;
    if (!cache.has(key)) {
      if (cache.size >= 120) cache.delete(cache.keys().next().value);
      cache.set(key, render(item, variant, thumb));
    }
    return cache.get(key);
  };
})();
