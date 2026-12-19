'use strict';
const $ = (s) => document.querySelector(s);
const icons = {
  check: '<path d="m5 12 4 4L19 6"/>',
  bookmark: '<path d="M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4Z"/>',
  comment: '<path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9l-6 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.3"/><rect x="14" y="3" width="7" height="7" rx="1.3"/><rect x="3" y="14" width="7" height="7" rx="1.3"/><rect x="14" y="14" width="7" height="7" rx="1.3"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  draft: '<path d="M2 3h4l14 14-3 3L3 6V3Zm12 17 6-6m-1 5 3 3M14.5 7.5 19 3h3v3l-5 5M8 14l-4 4 3 3 4-4m-8-3 7 7m-5-2-3 3"/>',
  trophy: '<path d="M7 3h10v6a5 5 0 0 1-10 0V3Zm0 2H3v2q0 5 5 5m9-7h4v2q0 5-5 5m-4 2v6m-5 1h10"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  play: '<circle cx="12" cy="12" r="9.3"/><path d="m10 8 6 4-6 4Z"/>',
  external: '<path d="M14 4h6v6m0-6L10 14m0-9H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/>',
  moon: '<path d="M21 13A9 9 0 1 1 11 3a7.5 7.5 0 0 0 10 10Z"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  expand: '<path d="M15 4h5v5m0-5-6 6m-4 4-6 6m5 0H4v-5"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 5V4q0-1-2-1H5Q3 3 3 5v10q0 1 2 1"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4"/>',
  close: '<path d="M5 5l14 14M19 5 5 19"/>',
  discord:
    '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 4Q7 3 9 3l.8 1.6q2-.35 4.4 0L15 3q2 .1 4 1 4.1 5.9 4 13.2-2.4 1.9-5.8 2.8l-1.4-2.3 1.8-1-.5-.4q-5.1 2.3-10.2 0l-.5.4 1.8 1L6.8 20Q3.6 19.1 1 17.2.9 10 5 4Zm3.3 5.4a2 2.4 0 1 0 0 4.8 2 2.4 0 1 0 0-4.8Zm7.4 0a2 2.4 0 1 0 0 4.8 2 2.4 0 1 0 0-4.8Z"/>',
  compact: '<path d="M21 11a9 8 0 0 1-12 7.7L3 21l1.5-5.2A9 8 0 1 1 21 11Z"/>',
  art: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m5 19 6-5 3 2 4-5 3 3"/>',
};
const icon = (n) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  icons[n] +
  '</svg>';
document.querySelectorAll('[data-icon]').forEach((i) => (i.innerHTML = icon(i.dataset.icon)));
const el = (tag, cls, value) => {
  const e = document.createElement(tag);
  e.className = cls || '';
  if (value !== undefined) e.textContent = value;
  return e;
};
function button(name, label, fn, show = false) {
  const b = el('button', 'action');
  b.setAttribute('aria-label', label);
  b.title = label;
  b.innerHTML = icon(name);
  if (show) b.append(label);
  b.onclick = fn;
  return b;
}
const { site, pages, aliases, drafts, replays, current: published, captured } = galleryData;
const home = published[''],
  siteName = home.siteName || home.title;
const clock = (f) => Math.floor(f / 1800) + ':' + String(Math.floor(f / 30) % 60).padStart(2, '0');
const list = [];
function add(group, label, path, type, current, idea, meta = {}, extra = {}) {
  list.push({ variant: 0, group, label, path, type, current: published[path] ?? current, idea, meta, ...extra });
}
const idea = (title, description) => ({ title, description });
add(
  'Drafting',
  'Drafting board',
  'drafting',
  'board',
  home,
  idea('Drafting', 'Choose captains, draft teams or review a match.'),
  { title: 'Drafting', detail: '4v4 and 5v5', short: '4v4 and 5v5' },
  { art: 'mediterranean' },
);
function match(g) {
  const sides = [0, 1].map((team) => g.players.filter((p) => p.team === team));
  const mode = sides.map((s) => s.length).join('v');
  const teams = sides.map((side) => side.sort((a, b) => Number(b.captain) - Number(a.captain)).map((p) => p.name));
  const title = teams.map((side) => side[0]).join(' vs ');
  const map = /^\d+$/.test(g.label) ? 'Map ' + g.label : g.label;
  const length = clock(g.frames);
  add(
    'Drafting',
    'Draft match · ' + mode,
    'drafting?match=' + encodeURIComponent(g.id),
    'draft',
    home,
    idea(title + ' · ' + mode, [map, length].join(' · ')),
    { mode, teams, title, short: length, detail: [mode, map].join(' · '), heading: mode + ' draft' },
    { game: g, matchMap: map, keywords: g.players.map((p) => p.name).join(' ') },
  );
}
drafts.forEach(match);
replays.forEach(shared);
add(
  'Site pages',
  'Leaderboard',
  'leaderboard',
  'leaderboard',
  published.leaderboard,
  idea('Leaderboard', 'Top 100 players by Elo and World victories.'),
  { title: 'Leaderboard', detail: 'Elo and World victories', short: 'Top 100' },
  { art: 'korea' },
);
add(
  'Site pages',
  'Replay home',
  '',
  'home',
  home,
  idea('War of Dots Replays', 'Watch shared battles, browse tournaments or open a replay.'),
  { title: 'War of Dots', detail: 'Shared games and tournaments', short: 'Replays' },
  { art: 'baltic_sea' },
);

function tournament(path, current) {
  const [id, matchId, slug] = path.split('/'),
    name = pages[id].title;
  const links = Object.entries(aliases)
    .filter(([, target]) => target === id)
    .map(([alias]) => path.replace(id, alias));
  let type = 'tournament',
    label = 'Tournament bracket';
  const proposed = idea(current.title, current.description);
  const meta = { title: name, detail: current.description, short: 'Bracket' };
  let art = 'netherlands';
  if (matchId === 'replays') {
    type = 'archive';
    label = 'Tournament replays';
    meta.short = 'Replays';
    art = 'caribbean';
  } else if (matchId) {
    type = slug ? 'game' : 'score';
    const recorded = matchId !== '3' && current.image;
    label = slug ? 'Tournament game' : recorded ? 'Tournament match' : 'Result without replay';
    const [pair, map] = current.title.split(' · ');
    const [left, score, right] = pair.replace(/ \([^()]*\)/g, '').split(/ (vs|\d+-\d+) /);
    meta.title = [left, (score ?? 'vs').replace('-', '–'), right].join(' ');
    meta.short = slug ? (map ?? current.description.split(' · ')[0]) : current.description.split(',')[0];
    meta.detail = name;
    proposed.title = meta.title;
    proposed.description = slug ? map + ' · ' + name : current.description;
    art = slug ? 'game' : recorded ? 'series' : 'egypt';
    if (!galleryData.fields[art]) art = slug ? 'korea' : 'normandy';
  }
  const recording = openings[art];
  if (recording) {
    // The published series heading is sorted by result. Use opening side order instead.
    meta.title = recording.players.join(' vs ');
    meta.mode = slug ? '1v1' : 'Series';
    meta.short = clock(recording.frames);
    proposed.title = meta.title;
    proposed.description = [slug ? recording.map : 'Opens on ' + recording.map, meta.short + (slug ? '' : ' total'), name].join(
      ' · ',
    );
  }
  add('Tournaments', label, path, type, current, proposed, meta, { links, art, matchMap: recording?.map });
}
for (const [path, page] of Object.entries(pages)) if (path) tournament(path, page);
const play = published.play;
add(
  'Site pages',
  'Room invite',
  'play?room=1234',
  'invite',
  play,
  idea('Join a War of Dots match', 'Open the room link to take a side and play.'),
  { title: 'Join a match', short: 'Room 1234', detail: 'Multiplayer' },
  { sample: true, art: 'normandy' },
);
function shared(r) {
  const names = r.players,
    count = names.length;
  const mode = /^\d+P$/.test(r.mode) ? r.mode + ' FFA' : r.mode;
  const duration = clock(r.frames);
  const ffa = mode.endsWith(' FFA');
  const teams = ffa ? null : names.map((s) => s.split(' & '));
  const meta = {
    mode,
    names: ffa ? names : null,
    teams,
    title: ffa ? count + '-player FFA' : mode === '2v2' ? '2v2' : names.join(' vs '),
    heading: mode,
    short: duration,
    detail: [ffa || mode === '2v2' ? null : mode, r.version ? 'v' + r.version : null].filter(Boolean).join(' · ') || 'Replay',
  };
  const matchMap =
    r.map == null
      ? 'Custom map'
      : /^\d+$/.test(r.map)
        ? 'Map ' + r.map
        : String(r.map)
            .split('/')
            .pop()
            .replace(/\.png$/i, '')
            .replace(/^map(\d+)$/i, 'Map $1')
            .replaceAll('_', ' ');
  const proposed = idea(
    ffa ? meta.title : names.join(' vs '),
    [ffa ? names.join(', ') : mode, matchMap, duration, r.version ? 'v' + r.version : null].filter(Boolean).join(' · '),
  );
  add(
    'Replays',
    'Replay · ' + meta.mode + (r.sample ? ' · Sample' : ''),
    'r/' + r.id,
    'shared',
    r.sample ? idea(proposed.title, proposed.description.replace(matchMap + ' · ', '')) : published['r/' + r.id],
    proposed,
    meta,
    {
      row: r,
      matchMap,
      sample: r.sample,
      keywords: [names.join(' '), r.map, r.mapKey, r.version].join(' '),
      art: r.id,
    },
  );
}
const special = [
  ['Play lobby', 'play', 'play', play, 'Play War of Dots', 'Continue a replay as a multiplayer match.', 'Multiplayer', 'ganges'],
  [
    'Experiment lobby',
    'play?new=experiment',
    'play',
    play,
    'Experiment mode',
    'Create a room and choose a map.',
    'Custom game',
    'vietnam',
  ],
  [
    'Continue replay',
    'play?from=<id>',
    'play',
    play,
    'Continue a replay',
    'Resume the match in the original browser.',
    'Multiplayer',
    'indonesia',
  ],
  [
    'External replay',
    's?=<link>',
    'external',
    home,
    'Open a replay',
    'Play a recording from a link.',
    'External link',
    'florida',
  ],
  [
    'Local replay',
    'mine/<id>',
    'local',
    home,
    'Local replay',
    'Only available in the browser that saved it.',
    'This browser',
    'guinea',
  ],
  [
    'Legacy hash link',
    '#/drafting',
    'legacy',
    home,
    'War of Dots Replays',
    'Open this older link in the replay player.',
    'Legacy link',
    'east_africa',
  ],
  [
    'Missing replay',
    'r/<missing-id>',
    'missing',
    home,
    'Replay unavailable',
    'Check the link or browse other replays.',
    'Not found',
    'yellow_sea',
  ],
];
for (const [label, path, type, current, title, description, short, art] of special)
  add(
    type === 'local' || type === 'external' ? 'Replays' : 'Site pages',
    label,
    path,
    type,
    current,
    idea(title, description),
    { title, short, detail: description },
    { sample: true, art },
  );
const previousRound = new URLSearchParams(location.search).get('round') === 'previous';
const categories = {
  'Other links': 'external',
  Matches: 'play',
  'All links': 'grid',
  Drafting: 'draft',
  Replays: 'play',
  Tournaments: 'trophy',
  'Site pages': 'globe',
};
let view = 'compare',
  group = previousRound ? 'Matches' : new URLSearchParams(location.search).get('tab') === 'all' ? 'All links' : 'Other links',
  format = 'discord',
  filtered = [],
  selected = 0;
const dialog = $('#details');

const present = (n) => n.toLocaleString('en-US');
function matchSearch(item, q) {
  const haystack = [
    item.label,
    item.group,
    site + item.path,
    item.meta.mode,
    item.keywords,
    item.idea?.title,
    item.idea?.description,
    item.current.title,
    item.current.description,
    ...(item.links || []),
  ]
    .join(' ')
    .toLowerCase();
  return q.every((part) => haystack.includes(part));
}
function theme(light) {
  document.body.classList.toggle('light', light);
  $('#theme').innerHTML = icon(light ? 'moon' : 'sun');
  $('#theme').setAttribute('aria-label', 'Switch to ' + (light ? 'dark' : 'light') + ' theme');
}
theme(false);
$('#theme').onclick = () => theme(!document.body.classList.contains('light'));
function toast(message) {
  const node = $('#toast');
  (dialog.open ? dialog : document.body).append(node);
  node.textContent = message;
  node.dataset.on = 'yes';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => delete node.dataset.on, 2300);
}
async function copy(item) {
  try {
    await navigator.clipboard.writeText(site + item.path);
    toast('Site link copied');
  } catch {
    window.prompt('Copy site link', site + item.path);
  }
}
function openLink(item) {
  const a = el('a', 'action', 'Open link');
  a.prepend(
    (() => {
      const i = el('i');
      i.innerHTML = icon('external');
      return i;
    })(),
  );
  a.href = site + item.path;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}
const sources = [
  { name: 'Fable 5.2', designs: fableDesigns },
  { name: 'Opus 5.5', designs: opusDesigns },
  { name: 'Gemini Neon', designs: neonDesigns },
];
const designs = sources.flatMap((source) => source.designs.map((d) => ({ ...d, source: source.name })));
const collection = coordinatedSets.map((layout, i) => ({ ...layout, source: sources[Math.floor(i / 3)].name }));
const matchDesigns = previousRound
  ? matchLayouts.map((layout, i) => ({ ...layout, source: sources[Math.floor(i / 5)].name }))
  : collection;
const classicDesign = [{ name: 'Classic', source: sources[0].name }];
for (const item of list) {
  if (previousRound) continue;
  if (!item.matchMap) {
    item.linkKind =
      item.type !== 'play'
        ? item.type
        : item.path.includes('experiment')
          ? 'experiment'
          : item.path.includes('from=')
            ? 'resume'
            : 'lobby';
    item.concepts = linkArt[item.linkKind].map(([name]) => ({ name, source: sources[0].name }));
    if (item.linkKind === 'score') {
      item.idea.title = item.meta.title.replace(/\d+–\d+/, 'vs');
      item.idea.description = item.current.description + ' · No recording';
    }
    continue;
  }
  if (item.meta.names) continue;
  const sides = item.meta.teams || openings[item.art]?.players;
  item.classic = sides?.length === 2 && sides.flat().length === 2;
}
const designsFor = (item) => (item.classic ? classicDesign : item.matchMap ? matchDesigns : item.concepts || designs);
const letter = (i) => 'ABCDEFGHIJKLMNO'[i];
const review = createReview();
function badge(item, next) {
  return el(
    'span',
    'badge',
    next
      ? item.classic
        ? 'Classic · 1v1'
        : letter(item.variant) + ' · ' + designsFor(item)[item.variant].name + ' · ' + designsFor(item)[item.variant].source
      : item.row?.sample
        ? 'Current · simulated'
        : item.sample
          ? 'Current · example URL'
          : 'Current',
  );
}
// Only draw cards near the viewport. The message and its thumbnail share one render.
const observer = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      if (target.isConnected) target.loadConcept();
    }
  },
  { rootMargin: '400px' },
);
function showDesign(img, item, variant, thumb = false) {
  img.loadConcept = () =>
    conceptArt(item, variant, thumb).then(
      (url) => (img.src = url),
      () => img.replaceWith(el('div', 'empty-art', 'Image unavailable')),
    );
  observer.observe(img);
}
function picker(item, index, inDialog = false) {
  if (item.classic) return document.createDocumentFragment();
  const row = el('div', 'picker');
  row.classList.toggle('nine', designsFor(item) === collection || !!item.concepts);
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Design for ' + item.label);
  let group;
  designsFor(item).forEach(({ name: design, source }, i) => {
    if (group?.dataset.source !== source) {
      group = el('div', 'designs');
      group.dataset.source = source;
      group.append(el('strong', 'model', source));
      row.append(group);
    }
    const b = el('button');
    b.type = 'button';
    b.title = 'Concept ' + letter(i) + ' · ' + design + ' · ' + source;
    review.markChoice(b, item, i);
    b.setAttribute('aria-pressed', i === item.variant);
    const img = el('img');
    img.alt = '';
    showDesign(img, item, i, true);
    const caption = el('span', '', letter(i));
    caption.append(el('span', 'designName', ' · ' + design));
    b.append(img, caption);
    b.onclick = () => {
      if (i === item.variant) return;
      choose(item, index, i);
      if (inDialog) inspect(index, true);
      else $('#gallery').children[index].querySelector('.picker [aria-pressed=true]').focus({ preventScroll: true });
    };
    group.append(b);
  });
  return row;
}
function choose(item, index, i) {
  item.variant = i;
  const old = $('#gallery').children[index];
  old.querySelectorAll('img').forEach((img) => observer.unobserve(img));
  old.replaceWith(card(item, index));
}
function preview(item, next) {
  const data = next ? item.idea : item.current;
  const box = el('div', 'preview ' + format);
  const text = el('div', 'message');
  if (next || data.siteName !== null) text.append(el('span', 'site-name', data.siteName || siteName));
  text.append(el('strong', 'link-title', data.title), el('span', 'description', data.description));
  if (format !== 'art') box.append(text);
  if (next || data.image) {
    const img = el('img', 'artwork');
    img.width = 1200;
    img.height = 630;
    img.alt = data.title;
    const fail = () => img.replaceWith(el('div', 'empty-art', 'Image unavailable'));
    img.onerror = fail;
    if (next) showDesign(img, item, item.variant);
    else img.src = data.image;
    box.append(img);
  } else if (format === 'art') box.append(el('div', 'empty-art', 'No preview image'));
  if (format !== 'discord') return box;
  const chat = el('div', 'chat');
  const avatar = el('img', 'avatar');
  avatar.alt = '';
  avatar.src = 'avatar.svg';
  const post = el('div', 'post'),
    line = el('div', 'byline');
  line.append(
    el('span', 'author', 'JTB'),
    el('span', 'guild', 'SCUG'),
    el('span', 'role-dot'),
    el('time', '', 'Yesterday at 05:07'),
  );
  post.append(line, el('div', 'url', site + item.path), box);
  chat.append(avatar, post);
  return chat;
}
function card(item, index) {
  const wrap = el('article', 'card');
  const head = el('div', 'card-head');
  const caption = el('h2', '', item.label);
  head.append(caption);
  const actions = el('div', 'card-actions');
  if (!item.sample) actions.append(button('copy', 'Copy site link', () => copy(item)));
  actions.append(button('expand', 'Inspect ' + item.label, () => inspect(index)));
  head.append(actions);
  const body = el('button', 'preview-hit');
  body.type = 'button';
  body.setAttribute('aria-label', 'Inspect ' + item.label + ' · ' + item.idea.title);
  body.onclick = () => inspect(index);
  if (item.concepts && view === 'compare') {
    wrap.classList.add('linkCompare');
    wrap.append(head, picker(item, index), review.bar(item, index), body);
  } else {
    wrap.append(head, body, review.bar(item, index));
    if (view !== 'current' && !item.classic) wrap.append(picker(item, index));
  }
  if (view === 'compare') {
    for (const next of [false, true]) {
      const side = el('div', 'side');
      side.append(badge(item, next), preview(item, next));
      body.append(side);
    }
  } else body.append(preview(item, view === 'concepts'));
  return wrap;
}
function detailSide(item, next) {
  const side = el('section', 'side'),
    head = el('div', 'detail-side');
  head.append(badge(item, next));
  if (next) {
    const download = button(
      'download',
      'Save PNG',
      async () => {
        const a = el('a');
        try {
          a.href = await conceptArt(item);
        } catch {
          toast('Image unavailable');
          return;
        }
        a.download = 'wod-' + (item.path || 'home').replace(/[^a-z0-9]+/gi, '-') + '-' + letter(item.variant) + '.png';
        a.click();
      },
      true,
    );
    head.append(download);
  }
  const block = preview(item, next);
  const image = block.querySelector('img.artwork');
  if (image) {
    const zoom = button('expand', 'View full image', () => {
      if (!image.src || !image.naturalWidth) {
        toast('Image is still loading');
        return;
      }
      const overlay = el('dialog', 'zoom'),
        big = el('img');
      big.src = image.src;
      big.alt = image.alt;
      overlay.append(
        big,
        button('close', 'Close image', () => overlay.close()),
      );
      overlay.addEventListener('click', () => overlay.close());
      overlay.onclose = () => overlay.remove();
      document.body.append(overlay);
      overlay.showModal();
    });
    head.append(zoom);
  }
  side.append(head, block);
  return side;
}
function inspect(index, switching = false) {
  const item = filtered[index];
  if (!item) return;
  selected = index;
  const header = el('div', 'detail-head'),
    name = el('h2', '', item.label);
  name.id = 'detailTitle';
  const x = button('close', 'Close', () => dialog.close());
  header.append(name, x);
  const address = el('div', 'address');
  address.append(el('code', '', site + item.path));
  if (!item.sample)
    address.append(
      button('copy', 'Copy site link', () => copy(item)),
      openLink(item),
    );
  const sides = el('div', 'sides');
  sides.append(detailSide(item, false));
  const design = detailSide(item, true);
  const choices = picker(item, index, true);
  sides.append(design);
  const note = el('p', 'note');
  if (item.row?.sample)
    note.textContent = 'Sample players and duration on the seven-player map. No public 7P replay was available.';
  else if (item.sample)
    note.textContent =
      'Example address. ' +
      (item.type === 'legacy'
        ? 'Chat apps cannot read the part after #.'
        : item.type === 'local'
          ? 'The file stays in its original browser.'
          : item.path.startsWith('play')
            ? 'Play links use the page title and description without Open Graph tags.'
            : 'No private link or file was used.');
  else if (item.type === 'shared' || ['game', 'series'].includes(item.art))
    note.textContent = 'The concept shows the recorded starting position and territory borders.';
  else if (item.concepts) note.textContent = 'Concept artwork uses an illustrative map.';
  else if (item.type === 'score' || item.type === 'game')
    note.textContent = 'This map is illustrative. No recorded map was available.';
  else if (item.type === 'draft' || item.type === 'board')
    note.textContent = 'The current link uses the homepage preview. The concept is local only.';
  else note.textContent = 'The current link is text only. The concept is local only.';
  if (item.art === 'series') note.textContent = 'Opening map of the series and total recorded play time.';
  if (
    (!previousRound || [10, 11, 12].includes(item.variant)) &&
    item.matchMap &&
    openings[item.game?.id || item.art]?.lines?.length
  )
    note.append(' Troop lines show only the opening quarter' + (item.art === 'series' ? ' of the first game.' : '.'));
  if (item.links?.length) note.append(' Also available at /' + item.links.join(', /') + '.');
  const foot = el('div', 'detail-foot');
  const prev = button('back', 'Previous link', () => inspect(index - 1)),
    next = button('next', 'Next link', () => inspect(index + 1));
  prev.disabled = !index;
  next.disabled = index === filtered.length - 1;
  foot.append(note, prev, el('span', 'count', present(index + 1) + ' / ' + present(filtered.length)), next);
  document.body.append($('#toast'));
  dialog.querySelectorAll('img').forEach((img) => observer.unobserve(img));
  dialog.replaceChildren(header, address, sides, review.bar(item, index, true), choices, foot);
  if (!dialog.open) dialog.showModal();
  history.replaceState(null, '', '#preview=' + encodeURIComponent(item.path || '/') + '&concept=' + letter(item.variant));
  if (switching) choices.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
  else {
    dialog.scrollTop = 0;
    x.focus({ preventScroll: true });
  }
}
dialog.addEventListener('close', () => {
  selected = -1;
  document.body.append($('#toast'));
  dialog.querySelectorAll('img').forEach((img) => observer.unobserve(img));
  dialog.replaceChildren();
  history.replaceState(null, '', location.pathname + location.search);
});
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) {
    const b = dialog.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) dialog.close();
  }
});
// The set overview is independent of per-link picks. Changing sets only previews them.
let stageIndex = 0;
function selectSet(i) {
  stageIndex = i;
  group = 'Matches';
  $('#search').value = '';
  if (view === 'current') view = 'compare';
  list.filter((item) => item.matchMap && !item.classic).forEach((item) => (item.variant = i));
  render();
}
function renderStage() {
  const stage = $('#setStage');
  stage.hidden = previousRound || group !== 'Matches' || view === 'current' || !!$('#search').value.trim();
  stage.replaceChildren();
  if (stage.hidden) return;
  const row = el('div', 'stageHead');
  const title = el('h2', '', letter(stageIndex) + ' · ' + collection[stageIndex].name);
  const buttons = el('div', 'stageButtons');
  collection.forEach(({ source, name }, i) => {
    const b = el('button', '', letter(i));
    b.title = name + ' · ' + source;
    b.setAttribute('aria-label', 'Preview set ' + letter(i) + ' · ' + b.title);
    b.setAttribute('aria-pressed', i === stageIndex);
    b.onclick = () => {
      selectSet(i);
      $('#setStage [aria-pressed=true]').focus({ preventScroll: true });
    };
    buttons.append(b);
  });
  row.append(title, el('span', 'stageModel', collection[stageIndex].source), buttons);
  const examples = el('div', 'stageExamples');
  for (const [mode, caption] of [
    ['1v1', 'Duel'],
    ['5v5', 'Draft'],
    ['10P FFA', 'Free for all'],
  ]) {
    const index = filtered.findIndex((item) => item.meta.mode === mode);
    if (index < 0) continue;
    const item = filtered[index];
    const button = el('button');
    const img = el('img');
    img.alt = caption + ' · ' + mode;
    const variant = item.classic ? 0 : stageIndex;
    showDesign(img, item, variant);
    button.append(img);
    button.onclick = () => {
      choose(item, index, variant);
      inspect(index);
    };
    examples.append(button);
  }
  stage.append(row, examples, review.setBar(stageIndex));
}
function render() {
  const q = $('#search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  filtered = list.filter(
    (i) =>
      (group === 'Other links' ? !i.matchMap : group === 'Matches' ? i.matchMap : group === 'All links' || i.group === group) &&
      matchSearch(i, q),
  );
  if (group === 'Matches') {
    // Lead with the 10-player example from the original Discord post.
    const first = filtered.findIndex((i) => i.row?.mode === '10P');
    if (first > 0) filtered.unshift(...filtered.splice(first, 1));
  }
  $('#summary').textContent = previousRound
    ? 'Previous designs · 15 per link'
    : group === 'Other links'
      ? list.filter((i) => !i.matchMap).length + ' link types · 3 Fable 5.2 designs each'
      : group === 'Matches'
        ? 'Field Glass for teams and FFA · Classic for 1v1'
        : filtered.length + ' link examples';
  refreshBulk();
  const grid = $('#gallery');
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === view));
  document.querySelectorAll('[data-group]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.group === group));
  $('#appIcon').innerHTML = icon(format);
  $('#formatName').textContent = $('#format').selectedOptions[0].text;
  grid.className = view + ' ' + format + '-grid';
  observer.disconnect();
  renderStage();
  grid.replaceChildren(...filtered.map(card));
  $('#results').textContent = q.length
    ? filtered.length === 1
      ? '1 matching link'
      : present(filtered.length) + ' matching links'
    : '';
  if (!filtered.length) {
    const no = el('div', 'no-results');
    const reset = el('button', '', 'Clear filters');
    reset.onclick = () => {
      $('#search').value = '';
      group = 'All links';
      render();
    };
    no.append(el('h2', '', 'No matching links'), reset);
    grid.append(no);
    return;
  }
}
for (const [name, key] of Object.entries(categories)) {
  const b = el('button');
  b.dataset.group = name;
  b.innerHTML = icon(key);
  b.append(name);
  b.onclick = () => {
    group = name;
    render();
  };
  $('#categories').append(b);
}
$('#views').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) {
    view = b.dataset.view;
    render();
  }
};
const bulk = $('#bulk');
function refreshBulk() {
  const targets = filtered.filter((item) => !item.classic);
  bulk.closest('label').hidden = !targets.length || (!previousRound && group === 'Matches' && !$('#search').value.trim());
  const title = group === 'Matches' ? 'Preview on matches' : 'Preview on visible links';
  $('#bulkLabel').textContent = title;
  bulk.setAttribute('aria-label', title);
  bulk.replaceChildren(new Option('Choose a design', '', true, true));
  bulk.options[0].disabled = true;
  bulk.disabled = !targets.length;
  if (!targets.length) return;
  const set = designsFor(targets[0]);
  const mixed = targets.some((item) => designsFor(item) !== set);
  const linkOnly = targets.every((item) => item.concepts);
  sources.forEach((source) => {
    const opt = el('optgroup');
    opt.label = source.name;
    set.forEach((design, index) => {
      if (design.source === source.name && (!mixed || targets.every((i) => index < designsFor(i).length)))
        opt.append(
          new Option(
            linkOnly && mixed
              ? letter(index) + ' · ' + ['Map', 'Illustration', 'Triptych'][index]
              : mixed
                ? 'Concept ' + letter(index)
                : letter(index) + ' · ' + design.name,
            index,
          ),
        );
    });
    if (opt.childElementCount) bulk.append(opt);
  });
}
bulk.onchange = () => {
  const index = Number(bulk.value);
  const targets = filtered.filter((item) => !item.classic);
  targets.forEach((item) => (item.variant = index));
  render();
  toast('Showing ' + letter(index) + ' on ' + targets.length + (targets.length === 1 ? ' link' : ' links'));
};
$('#search').oninput = render;
$('#format').onchange = (e) => {
  format = e.target.value;
  render();
};
document.addEventListener('keydown', (e) => {
  if (document.querySelector('.zoom') || $('#picks').open || e.target.matches('textarea,input,select,[contenteditable]')) return;
  if (dialog.open) {
    const variant = /^[a-o]$/i.test(e.key) ? e.key.toUpperCase().charCodeAt(0) - 65 : -1;
    if (variant >= 0 && variant < designsFor(filtered[selected]).length && !e.ctrlKey && !e.metaKey && !e.altKey) {
      choose(filtered[selected], selected, variant);
      inspect(selected, true);
    }
    if (e.key === 'ArrowLeft') inspect(selected - 1);
    if (e.key === 'ArrowRight') inspect(selected + 1);
  } else if (e.key === '/' && document.activeElement !== $('#search') && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    $('#search').focus();
  }
});
$('#roundLink').textContent = previousRound ? 'See new designs' : 'Previous designs & picks';
$('#roundLink').href = previousRound ? './' : '?round=previous';
$('#inventory').textContent =
  present(list.length) +
  ' examples · ' +
  list.reduce((n, item) => n + designsFor(item).length, 0) +
  ' concepts · Site snapshot ' +
  captured;
function openFromHash() {
  if (!location.hash.startsWith('#preview=')) return;
  const params = new URLSearchParams(location.hash.slice(1));
  const path = params.get('preview');
  if (!filtered.some((i) => (i.path || '/') === path) && list.some((i) => (i.path || '/') === path)) {
    group = 'All links';
    $('#search').value = '';
    render();
  }
  const index = filtered.findIndex((item) => (item.path || '/') === path);
  if (index < 0) return;
  const i = designsFor(filtered[index]).findIndex((_, i) => letter(i) === params.get('concept'));
  if (i >= 0) choose(filtered[index], index, i);
  inspect(index);
}
review.load().then(() => {
  render();
  openFromHash();
  window.addEventListener('hashchange', openFromHash);
});
