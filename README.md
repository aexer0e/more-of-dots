# More of Dots

[Download the latest More of Dots](https://github.com/aexer0e/more-of-dots/releases/latest): the `-setup.exe` installer for Windows, the `.dmg` for macOS on Apple silicon, or the `.AppImage` for Linux.

Version 2.0.0 includes an independent replay player and video exporter in the desktop app.

- Browse, search, download and play War of Dots replays
- Save independent replay simulations and export MP4 videos
- Back up discovered replays automatically
- Follow global leaderboards, track your progress, and compare players
- Create and edit custom maps, and try them in a test match

More of Dots runs on Windows and on macOS with Apple silicon. A Linux AppImage is also built, for playing the game through Steam's Proton; it is less tested. Region selection is unavailable: its tab is shown but cannot be opened.

## Custom maps

The editor saves maps in the game's format: terrain, infantry, tanks, cities, capitals and bridges. A map has 2 to 10 teams. Shock units are not placed; experiment matches turn every fifth infantry, counted from the last, into a shock unit, and the editor shows which ones. Adding infantry does not change which units already placed become shock units. A team's first city becomes its capital. Terrain is painted with a brush, line, curve, shapes (rectangle, ellipse, polygon), lasso, paint bucket and a smoothing brush that straightens jagged edges without adding colours the game does not use. **Run** plays the map from its first frame with the game's controls. Units of every team take orders, and the selected team's economy is shown; production is locked in a test match.

Maps are kept in the game's map folder only. **Save to game** checks the map first and writes nothing the game could not load: each team needs at least one unit, and every position must be on the map. A new map has no file until its first save that passes the check. **Duplicate** copies a map in the game, and **Import** adds maps from replays, map files and map codes. Drafts kept by earlier versions under `%APPDATA%\local.more-of-dots\map-drafts` are moved into the game once: drafts the game can load are saved there (an edit replaces its map), and every draft file is kept in `moved` or `not-moved` beside it.

If an older custom map is blocking lobbies, use **Delete** beside Edit in the map library. This permanently deletes the installed map and its companion PNG without keeping a backup. Unreadable maps appear with an error and can also be deleted.

## Replay player

The library filters replays by **Mode** (1v1, 2v2, FFA, King of the Hill, Blitz, Experiment, Avalanche) and **Map** (Vanilla or Custom). FFA covers free-for-alls of 3 to 10 players and King of the Hill matches of 2 to 10, and their player counts can be chosen apart. Cards show the count, such as 10P.

2v2 cards place each team on one side with teammates stacked individually. Free-for-alls of 5 or more list their players in two columns. Clicking a name filters to that player. The duration sits at the top centre between the map and mode labels. Player colours follow the game: blue, red, purple, orange, green, cyan, pink, yellow, brown, magenta. The game ships artwork for the first four; `node scripts/recolor-sides.mjs` makes the others from the blue artwork, as the game does.

Hover a replay card to replace its played time and date with a Play pill. Player names and winners stay visible. Double-click or drag over a name to select it for copying; a single click still filters by that player. Click Play to open the replay. The replay opens in its own window and starts within a second, while the rest of the replay is simulated in the background. Hovering the bottom of the window shows the playback pill; hovering the right edge shows the layer rail. Scrolling over the map zooms toward the pointer; scroll out to restore the full map. Drag the map to move the player window. Seeking keeps the current play state and silences audio until scrubbing ends. Space pauses, left/right seek five seconds, up/down seek a minute, `[` and `]` change speed, keys 1 through 9 toggle the layers, and F or double-click toggles fullscreen. In matches with three or more colours, each player's name, troops, funds with income, and casualties are drawn at the centre of their territory, as the game draws them since 1.5.1, and follow the map when zooming; the stat graphs of the last two minutes are an optional layer. Two-colour matches (1v1 and 2v2) keep the stats panel and the column of names at the top left.

Replays sound like the game: its match music, the fighting loop that swells with the number of units in combat, the unit-produced sound and the victory or defeat sound at the end. The speaker button in the pill has **Music** and **SFX** sliders; they start at the volumes saved in the game's settings. Playback speed changes when effects are triggered, while music and effects keep their normal pitch and duration. Seeking resets the audio to the selected replay position. The sounds are read from the installed game (Steam), so the app bundles no audio; without War of Dots installed, replays and videos are silent.

To export videos, select replays and choose **Record**. Pick the export folder, playback speed (1–30×), bitrate, resolution (480p, 720p or 1080p), how many videos to convert at once, which layers to show, and the music and SFX volumes. Videos are converted in the background, without opening a player, much faster than real time: about 120–150 frames per second at 1080p, so a 10-minute game at 1× takes roughly two minutes, and less at higher speeds. A floating panel shows progress; **Stop** cancels unfinished videos and removes their partial files. Videos are H.264 MP4 with the game's sounds as AAC audio (set both volumes to 0 for a silent video), encoded by OpenH264 and FDK AAC inside the app, so every platform encodes the same way. The bitrate is an upper limit; simple scenes use less. With audio, the last frame stays on screen for two seconds while the end sound plays.

Its internal engine, written in Rust, simulates replays for playback and renders video exports with the same drawing rules as the player, drawing frames with tiny-skia on the CPU on several cores. Playback draws decoded map and unit images in a worker-owned canvas, with frame parsing and read-ahead outside the UI thread. No game executable is launched or loaded. Each player window has its own renderer and keeps its replay's frames in memory, in independently compressed chunks of 60 frames, so seeking decompresses only the chunk it needs. See [replay frame chunks](docs/replay-frames.md).

The fast preview uses browser text and antialiasing, which can look slightly different from the maintained native renderer. Video exports and reference snapshots use the native drawing path. Simulation states are shared by both.

Version 2.0.1 corrects historical production, retreat, movement precision and naval damage. Validation compared all simulation states for 741 complete replays against 16 original game builds, with exact matches. One further recording crashes both matching original builds on an order for a nonexistent unit, so its full playback remains unverified. This validates the tested collection; older and unfamiliar versions still receive a playback attempt. Orders for units that have not appeared are deferred instead of stopping playback or recording. Number-only replays use a bundled catalog of starting layouts for all 95 official maps the game ships (57 two-colour, 9 three-colour, 14 four-colour, 10 five-colour, and one each for 6 to 10 colours), read from the game's own map table, plus seven avalanche layouts. The free-for-all maps from 400 up play on a 3840 by 2160 field. Every map plays in every match format: 1v1, 2v2 and free-for-all use the map's layout, and experimental matches turn some of its infantry into motorised units, as the game does. A map added by a later game update takes its layout from any of the player's replays that records it, such as an experiment-mode replay. See [integration notes](docs/replay-player-integration.md) for the player architecture and [2.0.1 release notes](docs/releases/2.0.1.md) for this update.

Simulated replays are not written to disk. On Windows, disposable WebView2 caches are trimmed to 50 MB. Startup removes the simulation caches and game probes left by earlier versions, and the Windows installer removes program files that are no longer used. Original replay backups, old map drafts and saved browser preferences are preserved.

### Developing the desktop app

Install Node and Rust, then run `npm ci` and `npm run dev:desktop`. On Windows and Linux also install [NASM](https://www.nasm.us/), which OpenH264 needs for its x86 assembly; release builds stop without it, and development builds warn and export slowly. The build scripts find it on `PATH` or in its installer's default folder (`C:\Program Files\NASM`); set `NASM` to its path if it is elsewhere. Apple silicon builds need no extra tools.

`npm run prepare:player` (run by `dev:desktop` and `build`) builds the engine in `engine/replay-sim` for the current platform, stages it with the bundled maps, the unit artwork and third-party notices, and writes a SHA-256 manifest for the staged resources.

`npm run check` checks the web modules. `npm run check:native` runs the Rust tests; on Windows it supplies the manifest that native dialog imports need in the test executable. `npm run check:engine` runs the engine tests, including checks pinned to values recorded from the original game builds. `npm run build` packages the app for the current platform: the NSIS installer on Windows, the app and disk image on macOS, and the AppImage on Linux. The draft release workflow builds all three into one draft release.

macOS and Linux installers cannot be built on Windows. To send them to testers before a release, push the branch and run `npm run installers`. It downloads the installers the Build workflow made for the current commit into `build/installers`, starting a build and waiting for it if there is none yet. It needs the GitHub CLI, signed in.

macOS builds are signed ad hoc, not notarized. The first time the app is opened, macOS asks to confirm it under **System Settings > Privacy & Security > Open Anyway**. Before a release, follow the [macOS test checklist](docs/macos-testing.md).

The parity and research tools that verified the engine against the original game builds are in `dev/parity`. They are for debugging only and are not part of the app.

### Hosted player

The same player and engine run in the browser at https://aexer0e.dev/wod-replay-player/. `npm run build:site` compiles the engine to WebAssembly and builds the site into `build/site`; it needs Rust's `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`). The site is published from `aexer0e/wod-replay-player`, which rebuilds from this repository when `VERSION` changes. See [hosted player notes](docs/web-player.md).

## Leaderboard

The Leaderboard tab reads public Elo and World top-100 snapshots from `wod-nations-map.moreofdots.workers.dev`. The app reads only the username from the local game's compressed settings and highlights that player. If no saved login is available, enter an exact username once. The password is never returned to the UI or sent to the worker.

Search runs locally. Compare up to ten players alongside your own rank and score over 24 hours, 7 days, 30 days, or all available history. The selected period is remembered across refreshes and restarts. Each player keeps a distinct color. The worker returns every two-minute observation where a selected player's rank or score changed and omits consecutive unchanged observations. Charts draw discrete steps at each change and extend the latest value to the end of the selected range. Axis ticks use uniform round intervals.

The app persists the latest snapshot and up to 12 history queries. It combines concurrent requests, uses the server's published refresh interval to wait for the next expected snapshot, and revalidates expired entries with ETags. Hidden tabs do not poll the network. Saved snapshots remain visible if a refresh fails. Only player histories requested by the current comparison are downloaded.

## Nations

The Nations tab shows the War of Dots Nations campaign from `wod-nations-map.moreofdots.workers.dev`: the current Red and Blue map, land and city control, each nation's players, cash and net worth, the top 10 ranked players on each side, and a momentum chart over 24 hours, 1 week, 30 days or all history. The campaign routes are public, so no access code or account is needed.

Captures arrive every 30 minutes, so the tab makes one request a minute after each expected capture instead of polling. That request asks only for captures newer than the last stored one. The ownership map (about 8 KB) is downloaded only when it changes. Ranges up to a week use every capture; 30 days and All use one capture per day, fetched once and stored, so older history is never downloaded twice. Economy data and rankings load only while the side columns are on screen; rankings come from the Leaderboard tab's cache. Hidden windows send no requests. The map is decoded and drawn in a worker. Below 1100 px wide the side columns are hidden and the map and chart fill the tab.

## Development examples

Run `npm run dev` to prepare local examples and start the web UI at `http://127.0.0.1:5173`. Startup copies the newest 100 replays at most, filling any remaining slots from the app's replay backups and skipping duplicate content. It also copies recent editor maps, and map layouts from recent replays into ignored `build/dev-data`. It also saves fresh public Elo and World rankings with available change-only history. All three tabs are populated before Vite starts. Subsequent offline starts can reuse the last saved leaderboard snapshot.

Set `WOD_GAME_DIR` if Steam is installed elsewhere. Backups default to the app's data folder (`%APPDATA%\local.more-of-dots\replay-backups` on Windows, `~/Library/Application Support/local.more-of-dots/replay-backups` on macOS); set `WOD_REPLAY_BACKUP_DIR` to use another backup folder. Only the username is read from game settings; credentials are never copied. Example edits and deletions last for the browser session and do not touch Steam files. Restarting creates fresh copies. Native playback is unavailable in the browser example workspace.

`npm run dev:web` runs the example workspace. `npm run dev:desktop` opens the native development app with the real backend, including replay conversion and playback.

Replay previews support embedded PNGs, old numeric map IDs, and the new relative PNG paths, including Eronion maps. The Custom badge checks the official `assets/fahero_maps`, `assets/zolamare_maps`, and `assets/eronion_maps` folders in discovered Steam installations. Embedded PNGs are compared with the installed images; legacy numeric map IDs remain vanilla. The Custom badge uses the installed assets rather than a bundled map list or image hashes. Each replay listing refreshes the check, including cached replays, so new Steam maps are recognized automatically. Maps absent from the local installation cannot be recognized by path or image. Shock units use the game's `motorised` storage key and infantry artwork with an upward chevron.

The leaderboard uses `/v1/leaderboard/refresh` to retrieve current rankings, exact last observed score changes, and selected player history in one request. Subsequent refreshes replace the overlap at the previous capture and append only changed points. Selection caches persist separately; changing players or range loads that selection once. The server publishes the refresh interval, currently two minutes. Older public endpoints remain supported by the API for previous app releases.
