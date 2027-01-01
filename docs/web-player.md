# Hosted replay player

The desktop replay player also runs as a static site, published from `aexer0e/wod-replay-player` to https://aexer0e.dev/wod-replay-player/. It uses the same player code and the same simulation engine as the desktop app.

## One source of truth

All code lives in this repository. The site repository holds a deploy workflow, a README and the game's sound files. On each deploy it checks out this repository, compiles `engine/replay-sim-web` to WebAssembly, builds the player page and publishes the result to GitHub Pages. No build output is committed anywhere.

## Parts

| Path | Role |
|---|---|
| `engine/replay-sim-web` | Compiles the `engine/replay-sim` library for `wasm32-unknown-unknown`, without its renderer, text and video export, and exports `open`, `add_map`, `run`, `finish` and the territory and chunk workers' entry points |
| `src/player/wasm-engine.js` | Loads the WebAssembly module and wraps its exports for the page and for Node |
| `src/player/host.js` | Chooses the backend: Tauri commands on the desktop, `web-host.js` in a browser |
| `src/player/web-host.js` | Answers `open_replay`, `replay_progress` and `replay_chunk` in the browser and keeps the engine's chunks in memory |
| `src/player/web-engine.js` | Worker that runs the WebAssembly engine and posts its chunks |
| `src/player/territory-worker.js` | Worker that keeps the territory for the engine worker and answers it when paying asks for groups |
| `src/player/chunk-worker.js` | Worker that finishes the engine worker's chunks (outlines, labels, deflating) and passes them to the page in order |
| `src/player/deflate-worker.js` | Worker that deflates the frames the chunk worker finishes |
| `site.html`, `vite.site.config.ts` | The site's page and its Vite build |
| `src/site/main.js` | The site's pages around the player: home, tournament brackets and replays, and the routes that link to them |
| `src/site/library.js` | Replays a visitor adds, kept in the browser's IndexedDB |
| `src/site/share.js` | Uploads, opens and stops sharing replays through the share worker, and downloads replay links |
| `src/site/leaderboard.js` | The Leaderboard page: the desktop app's Leaderboard tab (`src/leaderboard`), loaded when the page opens |
| `share/` | The `wod-replays` Cloudflare Worker that keeps shared replays in D1 and lists them for All replays (`share/src/listing.js`) |
| `src/site/bracket.js` | Lays out a Challonge double elimination bracket |
| `scripts/build-site.mjs` | Builds everything into `build/site` |
| `scripts/tournaments.mjs` | Publishes the tournament folders from the site repository |
| `.github/workflows/notify-site.yml` | Asks the site repository to rebuild when `VERSION` changes |

The browser build leaves out the `render` feature of `engine/replay-sim`: the renderer, its text and video export. Everything else is compiled unchanged.

## How the browser backend differs

- **Simulation** runs in a worker. It is one long synchronous call, so opening another replay terminates the worker and starts a new one. Other workers keep the territory, finish the chunks and deflate them meanwhile ([how the engine writes them](replay-frames.md#how-the-engine-writes-them)).
- **Frames** arrive as compressed chunks, the same stream the desktop player reads from the engine's standard output ([replay frame chunks](replay-frames.md)). The page keeps them as they are and the render worker decompresses one chunk at a time.
- **Official maps** are published under `maps/` and fetched only when a replay names one. Replays with an embedded map need nothing. The engine bundles 105 of them; the site repository adds the rest of the game's maps with `--maps`, laid out as in the game folder. `maps/index.json` lists every published map, so a replay card can show the map a replay names: by its image path, or by number in the Fahero, Zolamare and Eronion sets, as More of Dots looks them up in the game.
- **Player names** are drawn on a canvas by `web-host.js`, because the desktop engine renders them itself. They can differ by a pixel from the desktop labels.
- **Sound** is served from `audio/` in the site repository. A build without those files plays silently.
- **Not available**: video export, reference snapshots and the QA capture options, which use the native renderer.

## Pages and links

Every page has its own address under the site's folder, so any view can be shared:

| Address | Page |
|---|---|
| `/wod-replay-player/` | Home: drop a .rep, the visitor's replays, every shared replay, and the tournaments |
| `leaderboard` | The Elo and World victory top 100, with a tracked player and up to ten compared |
| `gt3` | A tournament's bracket |
| `gt3/105` | The bracket with match 105's replays open |
| `gt3/replays` | Every replay of a tournament, grouped by match |
| `gt3/105/6-city` | Watch the 6 City game of match 105 |
| `mine/<id>` | Watch a replay kept in this browser. It only works on the device that added it. |
| `r/<id>` | Watch a shared replay. It works on any device. |
| `s?=<link>` | Watch the replay at a link, such as a Discord attachment. The link may be percent-encoded. |

Earlier links put the same paths after `#/`, as in `/wod-replay-player/#/gt3/105`. They still open, and the address changes to the path once the page loads. The site moves between pages with the browser's history, so Back and Forward work as on any site.

GitHub Pages serves only the site's files, so the share Worker serves its pages (below). Should a path reach GitHub Pages anyway, its `404.html` opens the same page by its `#/` address. `src/site/base.js` names the site's folder in a `<base>` when the page has none, so the site's files load from any page.

The player shows only on the watch pages. The site sets hooks on `embedding` in `src/player/main.js`. While another page shows, the player ignores its keyboard shortcuts and file drops. Files dropped on any page are kept in the visitor's library. The player's back button returns to the page the visitor came from.

Replays a visitor adds stay in the browser unless they share one. They are stored in IndexedDB under the start of their SHA-256, so adding the same file twice keeps one copy.

## Link previews

Chat apps such as Discord show a preview of a link from tags in the page's HTML, and they never send the part of an address after a `#`. So the `wod-replays` Worker is routed at `aexer0e.dev/wod-replay-player*`: it serves each page as the site's `index.html` from GitHub Pages with a `<base>` naming the site's folder, the page's title, and Open Graph tags. Requests for the site's files pass through to GitHub Pages.

| Page | Preview |
|---|---|
| Tournament games and shared replays | Players, map, duration and opening position. Troop lines span the recording, with a shared zero baseline. |
| Tournament series | Opening map, total duration and separate histories for each game, or a matchup card when no recording exists. Scores and winners are omitted. |
| Tournament bracket and archive | Event name, dates and recorded match or replay counts |
| Drafting | The board or the selected match with team rosters and combined troop histories |
| Multiplayer | Lobby, experiment, continue or invite with the four-digit room code |
| Home, leaderboard and missing replays | Illustrated page previews |
| Local and external recordings | Generic site description |

The build writes the static images and route metadata in `og/pages.json` with `scripts/og-cards.mjs`. The Worker reads this index for page paths and tournament aliases, and serves `play.html` for multiplayer. Fragments such as `#/drafting` reach the server as the home page. Share the direct `drafting` path for a board preview.

The desktop app, browser and build all use `src/shared/preview-card.js` with Inter (SIL Open Font License in `scripts/og/OFL.txt`). Apply the share migrations through `0014_server_cards.sql` before deploying the Worker. Publish the site and deploy the Worker before `0015_king_of_the_hill.sql` and `0016_magenta_cards.sql`: the older Worker would label the replays as before, and the older site would draw the previews in the old colours. With the BROWSER binding enabled, the first image request for each design version captures the finished canvas on `render.html` using Cloudflare Browser Run. The Worker stores the JPEG in D1. The app and browser can still provide a fallback JPEG. Only the server or the maintenance script can mark an image current. Failed attempts keep the fallback and retry on demand after 30 seconds.

For a new design, increment `CARD_VERSION`, publish the site, then deploy the Worker. Existing desktop versions can keep sharing the same links. No desktop release is required.

Embed backgrounds use a uniform shade across the map. Draft cards keep the same starting territories as Past matches with a lighter tint. Past matches stores up to 180 evenly spaced samples per team, including the first and last. Embeds use the full replay history. To regenerate older public previews, run `node share/scripts/preview-cards.mjs` with a release build of replay-sim, inspect the images in `build/preview-v8`, then use `--publish` to update the images and backfill the draft troop histories. Local review comments stay under `runtime/`.

Chat apps keep a link's preview for a while, so a changed page can show its old preview in a link posted before.

## Sharing

The link button on a replay card uploads the replay and copies its `r/<id>` link. The id is the same as in the library, so sharing a file twice gives the same link. A shared replay's card keeps the button in view, and clicking it again copies the link without uploading.

The upload goes to the `wod-replays` Worker at https://wod-replays.moreofdots.workers.dev, which stores the file in the `wod-replays` D1 database:

| Request | Result |
|---|---|
| `POST /replays` with the file as the body | `{ id, token }`. `token` is missing when the file was already shared. |
| `GET /replays/<id>` | The file, or 404 when it is no longer shared |
| `PUT /replays/<id>/card` with `Authorization: Bearer <token>` and a JPEG body | Adds a fallback image if none exists |
| `DELETE /replays/<id>` with `Authorization: Bearer <token>` | Stops sharing it |
| `GET /fetch?url=<link>` | The replay at any link |

The Worker accepts and downloads files up to 1 MB that are a gzip or plain JSON replay with a map, cards up to 512 KB, and 10 uploads a minute from one address. Only `https://aexer0e.dev` and local addresses may call it from a page.

## Opening links

The home page opens a replay from a link typed into the drop area, or pasted anywhere outside a field, and `s?=<link>` opens one from an address. Pasted files are kept like dropped ones. Most sites, Discord included, do not let other pages read their files, so the Worker downloads every link. It stops reading past 1 MB and returns the file only when it is a replay, so it cannot be used to download anything else.

Discord attachment links stop working about a day after they are copied, so an `s?=` link to one does too. A shared `r/` link lasts.

The browser that shared a replay keeps its token. Removing the replay there also stops sharing it. Opening a shared link keeps the replay in the viewer's library, without a token.

Shared replays are kept until the sharer removes them. D1's free plan holds 5 GB, about 130,000 replays of the usual size.

To change the Worker, run these in `share/`:

```bash
npm install
npm run migrate -- --remote
npm run deploy
```

`npm run migrate` applies the database changes under `share/migrations`. To try the site and Worker together locally, build the site with `VITE_SHARE_API=http://localhost:8787`, serve `build/site` at `/wod-replay-player/` (the `site-files` preview, from `build/preview`), apply the migrations with `--local`, and run the Worker with `npm run dev -- --port 8787 --var SITE_ORIGIN:http://127.0.0.1:4174` (the `site-pages` preview). Then open `http://localhost:8787/wod-replay-player/`.

## Tournaments

Tournaments live in the site repository under `tournaments/<id>/`: the tournament's `.rep` files and a hand-written `tournament.json`. That file holds:
- the name, format, and start and end dates (`started`, `ended`)
- the final results
- every player with their bracket name and seed, plus their in-game `username` when it is known
- every match copied from Challonge
- optionally, `aliases`: earlier names of the folder. Links that use one open the same page, and the address changes to the current name.

The build assigns each replay to the match its two players played, matching the replay's usernames to the players' `username` fields. A replay whose players met more than once, such as a grand final and its reset, names its match in an optional `"replays": { "file.rep": 113 }` object. The build stops with a message when a replay's players are unknown or its match is ambiguous.

Map names come from the number of cities: 12 cities is "6 City". The order the games of a match were played in is not recorded, so a match lists its replays by map.

Pages show bracket names. When a player's in-game username is known and differs, it follows in brackets, as in `samuel i (clunch)`.

## Building locally

Requires Rust with the `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`).

```bash
npm run build:site
```

The output is `build/site`. Pass `-- --audio <folder>` to include sound files, `-- --maps <folder>` to include the game's map images, `-- --tournaments <folder>` to publish tournaments, and `-- --skip-engine` to reuse the last engine build.

## Checking parity

`scripts/web-engine.mjs` runs the WebAssembly engine (`engine/target/wasm32-unknown-unknown/release/replay_sim_web.wasm`) under Node and writes its JSONL output as a `.repsim`. `scripts/compare-web-engine.mjs` compares two `.repsim` files record by record.

On 8 October 2026, 11 replays from 1,095 to 43,350 ticks produced output identical to the desktop engine in every frame. All 11 were version 1.4.1 experiment-mode replays; other modes and older versions have not been compared yet.

On 20 October 2026 the WebAssembly engine simulated a 43,350-tick replay in 24.7 s under Node, about 1,750 ticks per second, against 7.9 s for the desktop engine. Before the frame chunks and territory caches it managed 250 to 300 ticks per second. Playback starts after the first frame, about two seconds after opening.

## Deployment

`notify-site.yml` runs on a push to `main` that changes `VERSION` and sends a `repository_dispatch` event to the site repository. It needs the secret `SITE_DISPATCH_TOKEN`: a fine-grained personal access token limited to `aexer0e/wod-replay-player` with read and write access to Contents.

The site repository's **Deploy site** workflow can also be run by hand against any branch, tag or commit of this repository. The published `version.json` records the version and commit that were built.

## Design

The site follows the design of More of Dots: the same tokens (`src/styles.css` and the top of `src/site/site.css`), tabs centred in the header, the replay browser's search row (search, Mode, Map, Length and Sort) and its replay cards: the map's name, the length and the match format along the top, the players in their side colours with their Elo rank, and when the replay was added, with Play and the card's buttons on hover. Clicking a name shows that player's replays, and clicking a match format shows only that format.

## Search, filters and stats

Both lists search and filter as More of Dots does. Text filters the list as it is typed and matches players' names, official map names, and custom maps by the "#" and hash their labels show. The box suggests the players and maps the text could mean, with how many replays each has under the other filters; choosing one, or clicking a name or map on a card, filters by that player or map and shows it as a chip in the box. Mode, Map (Vanilla or Custom), Length and Sort keep fixed widths, so changing them never moves the bar.

Maps are told apart as the app tells them apart: an official map by the image it resolves to, whether a replay names it by image or by number, and a custom map by the SHA-256 of its embedded image (`mapIdentity` in `src/site/sharing.js`, `map_key` in D1).

The share worker keeps the counts in D1 instead of computing them for each request (`share/migrations/0005_stats.sql`):

- `replay_players` has a row per player of each replay, indexed by name, so filtering and counting by player read only that player's rows.
- `player_stats` and `map_stats` hold each player's and map's number of replays and latest one. Suggestions read them when no other filter is set; with filters, the worker counts through the indexes.
- SQLite triggers keep all three in step whenever a replay is shared, described again or removed, so no code has to remember to update them.

## Troop lines

Each shared replay's troop lines (each side's troops over the match, 30 values a side) are kept in D1 with it, so All replays draws them without simulating anything:

- The browser or app that shares a replay sends its lines with its token (`PUT /replays/<id>/troops`), as it sends the link preview's card. The site also sends them for replays it shared before.
- `node share/scripts/troops.mjs --local|--remote` simulates replays that have none with the engine's command line, as the site build does for tournaments. Set `WOD_GAME_DIR` to the game's folder or to a built site's `maps/` folder for maps the engine does not bundle. A replay that cannot be simulated is kept with no lines and is not tried again.

## Leaderboard

The Leaderboard page is the desktop app's Leaderboard tab. The site reads the rankings through the share worker (`share/src/leaderboard.js`) at `<site>/api/v1/leaderboard` and `<site>/api/v1/leaderboard/refresh`, the routes of the service the app reads. The service takes a snapshot every two minutes, so every visitor shares one copy of each answer:

- The worker keeps each answer at the edge and in memory until the next snapshot is due, and joins requests that arrive while it is asking. The service is asked at most once per snapshot for each question in each Cloudflare location.
- Questions are put in one form: the board, the period and the players, sorted, at most eleven. The `since` of the app's delta requests is dropped, so visitors comparing the same players share an answer.
- A visitor who sends more than 30 questions a minute that no copy answers is turned away for a minute and shown the last copy, if any.
- The browser keeps the latest answer in local storage and asks again only when the next snapshot is due, and never while the page is hidden. Replay cards read the same copy for the ranks under players' names.

The site cannot read the game's login, so a visitor types their username once to track their own rank.
