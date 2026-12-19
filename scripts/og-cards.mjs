// Static images and route metadata for the share Worker. Replays, drafts and
// tournament games all use the same spoiler-free match renderer.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { roundName, sides } from '../src/site/bracket.js';
import { clock } from '../src/shared/preview-card.js';
import { recording, renderMatch } from './render-match.mjs';
import { pageCard } from './page-card.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const day = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
// When a tournament ran, as its page shows it: "Sep 5 – Oct 19".
const dates = (t) => (t.started ? (t.ended ? `${day(t.started)} – ${day(t.ended)}` : day(t.started)) : null);

export async function writeLinkPreviews(site, output = site) {
  const pages = {},
    aliases = {};
  let cards = 0;
  const write = (page, canvas) => {
    const file = path.join(output, 'og', page + '.png');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, canvas.toBuffer('image/png'));
    cards++;
    return 'og/' + page + '.png';
  };
  for (const [route, kind, title, description] of [
    ['', 'home', 'War of Dots Replays', 'Watch shared battles, browse tournaments or open a replay.'],
    ['drafting', 'board', 'Drafting', 'Choose captains, draft teams or review a match.'],
    ['leaderboard', 'leaderboard', 'Leaderboard', 'Top 100 players by Elo and World victories.'],
    ['play', 'lobby', 'Play War of Dots', 'Continue a replay as a multiplayer match.'],
    ['play?room', 'invite', 'Join a War of Dots match', 'Open the room link to take a side and play.'],
    ['play?new=experiment', 'experiment', 'Experiment mode', 'Create a room and choose a map.'],
    ['play?from', 'resume', 'Continue a replay', 'Resume the match in the original browser.'],
    ['legacy', 'legacy', 'War of Dots Replays', 'Open this older link in the replay player.'],
    ['missing', 'missing', 'Replay unavailable', 'Check the link or browse other replays.'],
  ])
    pages[route] = { title, description, image: write(kind, await pageCard(kind)) };

  // A small sprite sheet for the room code, including the terrain under each digit.
  const sheet = createCanvas(288, 1400);
  for (let digit = 0; digit < 10; digit++) {
    const frame = await pageCard('invite', { digit });
    sheet.getContext('2d').drawImage(frame, 564, 387, 288, 140, 0, digit * 140, 288, 140);
  }
  write('digits', sheet);
  const indexFile = path.join(site, 'tournaments', 'index.json');
  const index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : [];
  for (const summary of index) {
    const id = summary.id;
    for (const alias of summary.aliases ?? []) aliases[alias] = id;
    const folder = path.join(site, 'tournaments', id);
    const t = JSON.parse(fs.readFileSync(path.join(folder, 'tournament.json'), 'utf8'));

    const bracketSides = sides(t.matches);
    const games = new Map();
    for (const r of t.replays) (games.get(r.match) ?? games.set(r.match, []).get(r.match)).push(r);
    const matches = t.matches.filter((m) => m.scores[0] + m.scores[1] > 0);
    const count = games.size + ' matches';
    const archive = t.replays.length + ' replays from ' + count;
    const when = [dates(t), count].filter(Boolean).join(' · ');
    pages[id] = { title: t.name, description: when, image: write(id, await pageCard('tournament', { title: t.name, sub: when })) };
    pages[id + '/replays'] = {
      title: t.name + ' replays',
      description: archive,
      image: write(id + '/replays', await pageCard('archive', { title: t.name, sub: archive })),
    };

    async function gameCard(r, series, total) {
      const layout = recording(fs.readFileSync(path.join(folder, r.file)));
      const terrain = layout.map?.map_surface || !r.thumb ? undefined : fs.readFileSync(path.join(folder, r.thumb));
      return renderMatch(
        layout,
        { ...r, label: r.map, series, frames: total ?? r.frames, mode: series ? 'Series' : undefined },
        terrain,
      );
    }
    for (const m of matches) {
      const route = id + '/' + m.id;
      const tag = roundName(m.round, bracketSides) + ', match ' + m.id;
      const played = games.get(m.id) ?? [];
      const first = played[0];
      const title = first ? first.players.join(' vs ') : [m.player1, m.player2].join(' vs ');
      const total = played.reduce((n, r) => n + r.frames, 0);
      pages[route] = first
        ? {
            title,
            description: ['Opens on ' + first.map, clock(total) + ' total', t.name].join(' · '),
            image: write(route, await gameCard(first, played, total)),
          }
        : {
            title,
            description: tag + ' · ' + t.name,
            image: write(route, await pageCard('score', { tag, title, sub: t.name + ' · No recording' })),
          };
      // Match the site's slug order, including duplicate map names.
      const used = new Map();
      for (const r of [...played].sort((a, b) => String(a.map).localeCompare(String(b.map), undefined, { numeric: true }))) {
        const base = (r.map ?? 'game').toLowerCase().replace(/[^a-z0-9]+/g, '-');
        used.set(base, (used.get(base) ?? 0) + 1);
        const slug = used.get(base) > 1 ? `${base}-${used.get(base)}` : base;

        const key = route + '/' + slug;
        pages[key] = {
          title: r.players.join(' vs '),
          description: [r.map, clock(r.frames), t.name].filter(Boolean).join(' · '),
          image: write(key, await gameCard(r)),
        };
      }
    }
  }
  fs.mkdirSync(path.join(output, 'og'), { recursive: true });
  fs.writeFileSync(path.join(output, 'og', 'pages.json'), JSON.stringify({ pages, aliases }));
  // The shared replay card is drawn in the visitor's browser with the same font.
  for (const weight of ['500', '700'])
    fs.copyFileSync(path.join(here, 'og', `Inter-${weight}.ttf`), path.join(output, 'og', `Inter-${weight}.ttf`));
  fs.copyFileSync(path.join(here, 'og', 'OFL.txt'), path.join(output, 'og', 'Inter-OFL.txt'));
  return { pages: Object.keys(pages).length, cards };
}
