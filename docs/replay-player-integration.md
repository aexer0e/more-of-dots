# Independent replay player integration

Implemented on 2 October 2026 in `codex/replay-player-integration`, based on `58c8d16b7ba317dc2ddab1732b720e20ced0645d`.

## Approved interface

Replay cards show each player's Elo rank as a small "RANK n" caption under the name (concept R1), so ranks never widen the matchup line. 3P and 4P matchups wrap after the second player. The library filters are two dropdowns: Mode (1v1, 2v2, 3P, 4P, Experiment, Avalanche) and Map (Vanilla, Custom). Mode comes from each replay's `mode`; free-for-all and older replays without one are classified by their number of sides.

The player window uses the system title bar, titled with the matchup. A floating pill holds play/pause, time, the seek bar, duration, speed and fullscreen. The right rail holds nine shared layers (shortcuts 1–9). In Drafting replays, 5 toggles individual territory stats and team totals together, 6 toggles status icons, and 0 toggles team shading. Shading starts on for each draft. All layers default to on except 7, City connections, and 9, Stat graphs. In matches with three or more colours, names (8) and stats (5 in drafts, 6 otherwise) are drawn at each side's territory centre, as the game draws them since 1.5.1; two-colour matches keep the stats panel and the top-left name column, with Stat graphs showing the same panel: the engine places them (`Territory::update_centres` in `engine/replay-sim/src/territory.rs`) and sends each side's point as `centres` in the core JSON; `drawTerritoryLabels` in `src/player/overlays.js` and `territory_labels` in `frame_draws.rs` draw them. Sides without units get no label. Playback and export share these defaults; the v2 preference key applies them once on upgrade and saves subsequent choices. Each appears only while the pointer is over its own edge of the window and hides 0.45 s after it leaves; keyboard actions show the affected control briefly. Seeking keeps the play state (mpv-style): the seek bar shows a time tooltip with the offset from the playhead, scrubbing draws only the newest target, and playback continues from the release point. Arrows seek ±5 s, Up/Down ±60 s, `[`/`]` change speed. Recording is started from the library's Record action; the player then shows REC progress and Stop in the pill.

Playback starts on the first simulated frames. The simulator streams to stdout; frames are indexed as each chunk arrives ([replay frame chunks](replay-frames.md)), and the seek bar hatches the range that is still being simulated. A simulation error ends playback at the last good frame and is reported in the player.

## Source and process boundaries

| Area | Responsibility |
| --- | --- |
| `src/main.ts`, `src/styles.css`, `src/replays/export.ts` | Library, its Play entry point, and the Record setup dialog and export queue |
| `player.html`, `src/player/main.js`, `src/player/player.css` | Dedicated player window, transport and layer rail |
| `src/player/client.js`, `worker.js`, `scheduling.js` | Worker bridge, latest-target scheduling and bounded read-ahead |
| `src/player/engine.js`, `map.js`, `frontline.js`, `overlays.js`, `local-renderer.js`, `native-renderer.js` | Replay presentation, local sprite playback and native export commands |
| `src-tauri/src/player.rs` | Streamed frame chunks and per-window workers |
| `src-tauri/src/export.rs`, `src-tauri/src/video.rs` | Background export queue, OpenH264 and FDK AAC encoders, MP4 writing and fast start |
| `engine/replay-sim/src/video.rs`, `frame_draws.rs` | Converter: simulate, build the player's draw list (Rust port), render offscreen, stream frames |
| `engine/replay-sim` | Maintained independent simulation and tiny-skia renderer source |
| `engine/maps` | The deployment catalog and the bundled map surfaces |
| `notices`, `public/player-assets` | Third-party notices and presentation artwork |
| `src-tauri/src/game.rs` | Finds Steam libraries and the game's files on Windows, macOS and Linux |
| `scripts/prepare-player.mjs` | Builds and stages the engine for the current platform, with resource hashes |

Conversion executes the internal `replay-sim` engine. Playback parses frame batches and draws reusable map/unit images in an OffscreenCanvas worker. MP4 export draws frames with tiny-skia on the CPU, on several surfaces at once, and sends RGB24 frames to the OpenH264 encoder compiled into the app (`src-tauri/src/video.rs`) at 30 fps. A separate thread converts frames to I420 with BT.709 coefficients; the soundtrack is AAC-LC from FDK AAC, and the result is written as a fast-start MP4. No game executable, game runtime, game-version vault or injection payload is part of this path. War of Dots is not launched for playback or recording.

Sessions are keyed by player window. Closing one window terminates only its workers; closing the app terminates all of them. On Windows, job objects also terminate workers if the host process exits unexpectedly; elsewhere a worker stops when its pipe to the app closes. Each window keeps its simulated frames in memory, about 36 MB for a 24-minute replay, and drops them when it closes or opens another replay. Exports use temporary files and publish the result only after success. An existing destination survives conversion/encoding failure.

The recorder installer, signed recorder-manifest workflow, native recorder-update module, old player frontend and recorder install/update frontend have been removed. The app release workflow stages the independent player and builds one More of Dots installer. Historical Python comparison tools remain in `dev/parity` for debugging; they are excluded from the application build. The legacy recorder package and its tests have been removed. Superseded installer tests were retired, and desktop packaging checks enforce the independent resource boundary. Rust behavior tests cover session separation and shutdown.

The library's Record action opens an export dialog (folder, playback speed, bitrate, resolution, simultaneous exports, layers). Each video runs `replay-sim --export-video`, which simulates in order, draws frames on up to four surfaces at once (`--render-threads`; the export queue divides the cores between simultaneous videos) and streams RGB24 to the backend in order; the encoder converts to I420 on its own thread, writes H.264 and AAC into an MP4, then moves the index to the front. On a 16-thread Windows machine, 3,001 frames at 1080p converted at 115 frames per second, the same as the earlier OpenGL and Media Foundation path (114). Against the earlier OpenGL renderer, the map, units, bars and icons are pixel-identical; text and the antialiased front lines differ slightly at their edges. No player window opens and nothing plays in real time.

## Sound

The player and video export reproduce the game's replay sounds. The rules were read from the game's `SoundManager` (static analysis of the installed game; nothing is injected or launched) and are implemented twice, in `src/player/sound.js` (Web Audio) and `src-tauri/src/audio.rs` (export mixer):

- music: a match plays `won.wav` on repeat at the music volume and pauses when the game ends;
- fighting: every tick reports the number of units in combat (`set_fighting`). Each frame the count is smoothed, s += 0.03 × (n − s); the loop starts at 0.2 × sfx once s is non-zero and then plays at min(1, √s / 5) / 3 × sfx;
- a side that produced units plays `produce_unit` at the sfx volume;
- at the end the loop stops and victory (any recorded result but 0) or defeat plays at half the sfx volume;
- the mixer has eight channels; a sound with no free channel is dropped.

The simulator adds `"audio":[fighting,producedSides]` to each state record and the replay `result` to the static record; the converter reports the same cues on stderr (`sound frame fighting sides`, `result value`). Nothing is bundled: the sounds are the installed game's own files (`assets/music/won.wav`, `assets/sound_effects/*.wav`, found through the same Steam discovery as the maps). The player loads them through the asset protocol (`game_audio` allows exactly those five files) and streams the 8½-minute music from disk; the export mixer decodes the effects and streams the music, resampling the 44.1/96 kHz effects to 48 kHz. Without the game, the volume button is disabled and videos have no audio track. Exports add a 192 kbit/s AAC track and hold the last frame for two seconds so the end sound finishes. In the desktop app, music and the fighting loop played without a click; a QA run (`--qa-audio`) confirmed the fighting gain, a production sound and the victory sound at the end.

## Avalanche

Avalanche uses the classic rules. From the game's scene setup: the live game rewrites the map (side 1 gets 7-unit clusters where cities were) and the replay stores the result, and every second side (1, 3) starts with 15,000 funds. The stored capital indices no longer name cities; the simulator then lets the side's largest group draw on its funds. That choice is empirical: replays have no native trace, so each recorded order's first waypoint (where the player clicked the unit) is compared with the simulated unit position. Across the seven sample avalanche replays 57–77% of orders start exactly on the unit and no ordered unit is missing, in line with verified classic replays (30–60%); the other funding rules tried scored lower or lost units. This is strong evidence, not proof of parity.

Custom maps can be saved with fewer capitals than sides, or none (`"capitals": []`). The game gives a side without a capital entry its first city as capital, without looking through the listed capitals, and funds the group that holds it. A listed capital the side does not own still falls back to a listed capital it owns, then to its first city. Native traces of the installed 1.4.1 build show this: on a two-colour map saved without capitals, a 22,020-frame 1v1 matches in every state, and on a three-colour map with two listed capitals the third side's capital is its first city, not the listed capital it owns. Up to 2.5.1 such a side never earned funds, and from 2.5.2 to 2.6.0 its largest group was funded instead, which produced units in the wrong cities and diverged from the game once a side's groups were split.

## Validation during integration

| Check | Result |
| --- | --- |
| Existing web checks and TypeScript | 44 tests passed; type check passed |
| Rust library | 36 tests passed, including indexed reads, invalid inputs, separate sessions and cache invalidation |
| Desktop permissions/retired IPC/packaging | Three checks passed |
| Infantry boat approaching shore | All 301 state records matched the validated trace |
| Tank boat approaching shore | All 301 state records matched the validated trace |
| Motorised unit at sea | All 121 state records matched the validated trace |
| Integrated boat renderer, frame 300, all layers, 1920×1200 | Zero changed pixels against the previously validated renderer output |
| Saved 1.4.1 library replay using `mode: 1v1` | Converted and played in the native app |
| MP4 export from that replay | H.264, 1920×1080, 30 fps, 61 frames / 2.033333 seconds |
| Stop during longer export | Valid partial MP4, 127 frames / 4.233333 seconds |
| Native UI | Library Play, loaded thumbnails, two-column menu, setup, REC/Stop, keyboard seeking, fullscreen, layer shortcut and two separate replay windows checked |

Local evidence is in `build/player-qa`: `simulation-checks.json`, the three boat `.repsim` files, `integrated-boat-300.png`, `integrated-boat.mp4`, `integrated-real-300.png`, `integrated-real-complete.mp4` and `integrated-real-stopped.mp4`. Development logs are `build/player-native-check.log` and `build/player-dev3.log`. These generated files are ignored by Git.

The state and pixel comparisons preserve the existing validated implementation through the integration. They do not establish universal 100% parity for every replay. The new saved-replay mode aliases have been exercised for import/playback; this integration did not add a full native-game state comparison for that saved match.

## Supported profile and remaining limits

The converter attempts any version with map data and two to four color sides. It reads a map object or the legacy `custom_map` object, uses nested mode labels when the top-level mode is absent, and accepts string player labels as well as structured names. Classic is the fallback for unknown match labels, including World. Motorised deployments or explicit motorised production select the experimental rules. Source version and mode remain in the output metadata.

Number-only replays resolve through `engine/maps/deployments.json`, embedded in the engine. The game keeps one layout per official map, without motorised units, and every map can be played in every match format. The catalog holds all 95 maps in the game's map table on 12 December 2026 (version 1.5.1): 57 two-colour maps (0–56), nine three-colour (100–108), 14 four-colour (200–213), ten five-colour (300–309) and the six- to ten-colour maps 400, 500, 600, 700 and 800, plus seven saved avalanche layouts. Maps 300 and up are in the game's `custom_maps` folder; a 3840-pixel-wide map image plays on a 3840 by 2160 field. 1v1, 2v2, free-for-all and unfamiliar match labels use the classic layout; experimental turns every fifth infantry, counted back from the last and never the first, into motorised, listed last first, and keeps tanks, cities, capitals and bridges. Formats that name a number of colours (`v3`, `3pffa`, `v4`, `4pffa`) still require a map with that many. `dev/parity/dump-game-maps.ps1` reads the map table from a running game through the Python probe, and `dev/parity/import-game-maps.py` adds the maps the catalog lacks after comparing every existing entry with the game: all 94 classic and experimental layouts it held matched exactly. `dev/parity/harvest-replay-deployments.py` adds maps from replays that record their layout instead. When a replay names a map the catalog still lacks, the engine looks through the replay folders and backups the app passes with `--replay-dir`, newest first, for a replay of that map that records its layout in any mode, and converts it. On 25 October all 751 number-only replays on the development machine opened, and the 12 that previously lacked a layout (maps 38 and 51–56, in 1v1, 2v2 and experimental) played to their recorded ends with no deferred or pending orders. Explicit map objects and `custom_map` remain authoritative. External custom PNGs must be available beside the replay, in its `maps` directory, or at the declared path. Official asset paths resolve through the installed game, without regard to case; bundled surfaces are available without a game installation. The converter does not invent a deployment for a map no source records.

The catalog was recovered from the supplied archive on 4 October. `dev/parity/recover-replay-deployments.py` groups full official-map snapshots by map number and mode and requires their geometry to agree. Classic recovery combines the experimental infantry and motorised positions, using the first recorded orders to restore original unit IDs. Retained infantry preserve their sequence, and a constrained search accepts only a unique ordering. Of 31 recovered classic layouts, 25 have every initial ID observed; six have a total of eight unobserved positions determined uniquely by the remaining sequence. Ambiguous or conflicting orderings remain unresolved. Unit types, IDs and starting positions are mode-specific; simply dropping experimental motorised units would misassign subsequent orders.

Fahero 24 illustrates the original defect: four experimental files contain the same complete layout, while 11 classic files contain only its number. Those classic files agree on all 50 initial ID/position pairs. The catalog restores 18 infantry and seven tanks per classic side, versus 14 infantry, seven tanks and four motorised units per experimental side. The old error incorrectly said numbered-map playback was impossible. The new error identifies an unavailable layout for the specific map/mode. The cache now hashes installed terrain resolved from numeric IDs, and catalog changes invalidate it through the engine manifest.

The numbered-map recheck completed 542 of the previously rejected 661 files through their recorded ends, including all 12 numeric Map 24 files. The remaining 119 have no catalog layout; no unexpected simulation failures occurred. Of the newly accepted files, 45 deferred orders and eight ended with unresolved IDs. Combined archive coverage is now 1,930 of 2,049 files. For each of the 43 saved experimental/avalanche profiles, replacing the explicit map with its number produced byte-identical output through frame 300. The 14 engine tests, six recovery-algorithm tests and 63 native tests passed. Evidence is in `build/replay-audit/map-catalog-results.json`, `deployment-evidence.json` and `catalog-snapshot-comparisons.json`.

Legacy `{rate, ratio}` commands retain their fractional infantry/tank mixture and spending rate. The reconstructed legacy production profile queues the next type after a successful birth and retains it during blocked or underfunded attempts. Ratio 1 selects infantry and ratio 0 selects tanks. Explicit modern `{production_rate, production_type}` commands retain their existing behavior. Legacy movement, combat, prices and supply currently share the 1.4.1 implementation; exact historical balance and random-number ordering have not been validated against older game binaries. The static record marks these conversions with `historical_rules_approximate` and a distinct `simulation_profile` when using the legacy production profile.

An order for a unit that has not yet appeared no longer aborts playback or export. The converter keeps its latest order and applies it when that ID appears. It creates no replacement units. State records expose cumulative `compatibility.deferred_orders` and the remaining `pending_orders`; unreached IDs remain unresolved at the recorded end. This is a best-effort recovery from simulation drift, not evidence that the original match was reconstructed exactly. Invalid production-zone indices are discarded, unknown auxiliary commands are ignored, and version strings alone never block conversion.

The 3 October archive recheck simulated all 1,088 legacy files with map data through their recorded ends, with render state enabled. All completed. Across them, 77 files deferred 1,780 order events; 17 files ended with 237 unresolved unit IDs. The other 1,011 legacy files required no deferred-order recovery, which still does not establish historical parity. The 299 previously accepted modern files had identical final states after excluding the added diagnostics. The World file also completed, for 1,388 completed archive files overall. A separate final-reader check accepted those 1,388 and rejected only the 661 files without map deployments. Two legacy export samples, including the four-player `custom_map` replay, produced four raw video frames each; the final engine produced identical PNG captures. Evidence and the searchable report are in `build/replay-audit`.

MP4 uses lossy H.264 and AAC; pixel comparisons apply to native rendered PNGs, not compressed video. The local preview uses browser fonts and antialiasing, so its pixels can differ from native exports. Full simulation traces can be large, and conversion finishes before playback starts. These changes do not establish universal game parity. Installer generation passed as described below; installation and installed-app playback have not been tested.

## Performance follow-up, 3 October 2026

The UI posts paint requests without waiting inside its animation loop. One paint runs while one latest target may wait; additional seeks replace that target. Recording waits for every frame and never uses playback frame dropping. Preview updates during recording are limited to ten per second. Resizing and seeks invalidate obsolete requests. Artwork is decoded once per replay, and dynamic text images use a 128-entry cache.

Read-ahead requests up to 90 states per batch and keeps at most 540 frames and 24 MiB of encoded JSON. JavaScript object storage adds overhead beyond that encoded-byte budget. Backend responses are capped at 8 MiB and 120 frames; partial batches fall back to fetching the requested row. Binary responses are transferred to the worker, where JSON parsing occurs. Frame indexing skips state properties rather than allocating entire states. Cached conversions bypass the conversion lock, and frame reads use a separate replay-index lock from rendering/encoding. Worker process shutdown is dispatched outside the window event callback.

Native recording reuses RGB readback buffers and resizes its render surface only when dimensions change. It no longer compresses each frame to PNG or sends PNGs through an image decoder before video encoding.

Measurements on this machine at 1920×1080, using warmed runs:

| Check | Result |
| --- | --- |
| Saved match, frames 3000–3300, buffered local playback | 301 frames in 818 ms; median 1.5 ms/frame; p95 9.3 ms |
| UI heartbeat during that run, requested every 10 ms | Maximum observed gap 13.8 ms |
| Saved-match native rendering/transport, 30 repeated frames | PNG baseline mean 69.1 ms; RGB mean 21.4 ms, 3.22× faster |
| Boat native rendering/transport, 30 repeated frames | PNG baseline mean 25.3 ms; RGB mean 4.31 ms, 5.86× faster |
| Native RGB versus baseline PNG, both scenarios | Zero changed pixels |
| Native frame 300 versus saved boat and real-match captures | Zero changed pixels in both |
| New boat MP4 | Valid H.264, 1080p, 30 fps, 61 frames |
| Scheduling/buffering regressions | 8 tests passed, including 200 queued seeks, cancellation, reset races and partial batches |
| Web suite and native suite | 52 web tests plus TypeScript passed; 38 Rust tests passed |

These are presentation and frame-transfer measurements, not full conversion or video-export timing guarantees. The sampled saved match is moderate in size; unusually large states may take longer. The native export checks preserve the previously validated renderer, while preview pixels can differ as described above.

Evidence is under ignored `build/player-perf`: `boat-performance.json`, `real-performance.json`, `native-transport.json`, `real-native-transport.json`, reference/preview PNGs and new MP4s. `dev/parity/benchmark-player-renderer.py` compares a separately archived baseline with the integrated worker using the exact same drawing request. Development-only `--qa-performance` can save playback timings, buffer counters and drawing requests for another fixture; `--qa-performance-start` selects a later portion of a match.

## Development

### Thumbnail, audio and World replay follow-up, 3 October 2026

Thumbnail duration sits at the top center, with map on the left and mode on the right. 2v2 uses the same two-column sizing and row spacing as 4P, with teammates stacked on their own side. A missing leaderboard rank reserves its line so the opposing names stay aligned. Each name and winner name filters by that individual username. Highlighting uses each button's player index, so regrouping teams cannot put another player's text on a button. The desktop replay index schema is version 5 and rebuilds older summaries that joined teammates into one name; the desktop binary must be rebuilt to include that existing parser change.

Playback audio runs at its natural rate independently of replay speed. Music retains its position on pause/resume and user interaction; an explicit seek still moves it to the requested replay time. The offline export mixer already advances samples at their natural rate.

The supplied `aexer0e-vs-ыывап.rep` declares version `1.4.1`, mode `world`, end tick 4845, and contains an embedded terrain image, deployment and 193 command ticks. Its original blocker was the mode allowlist. The permissive reader now attempts it with Classic rules and marks the rules as approximate. The original file is unchanged. Completion still does not establish World-mode accuracy.

Use `npm ci`, then `npm run dev:desktop` with Node and Rust installed. The installed application carries the engine runtime and encoder. `npm run check` runs the web checks; `npm run check:native` runs the Rust tests, supplying the test manifest on Windows. `npm run check:engine` covers legacy reading, gzip, mode inference, fractional production, queue behavior and deferred orders. `dev/parity/audit-replay-compatibility.py` runs an existing replay inventory through its recorded ends and can compare modern final states with an archived engine.

Initial integration validation used development compilation and execution. Release packaging was subsequently requested and completed; no release was published or changes pushed.

## Requested packaging check, 3 October 2026

`npm run build` completed with exit code zero using the local GNU Rust toolchain. The first attempt needed Cargo added to the build shell's PATH. A second attempt exposed a target-directory mismatch: Cargo honored `CARGO_BUILD_TARGET`, while Tauri's bundler looked in the default output directory. The version wrapper now passes that configured target to Tauri, while preserving any explicit CLI target. Both new regression tests passed. The size audit now finds target-specific output directories and checks the current version's installers.

Version 1.3.4 outputs are under `src-tauri/target/x86_64-pc-windows-gnu/release/bundle`:

| Artifact | Size |
| --- | --- |
| `nsis/More of Dots_1.3.4_x64-setup.exe` | 46.87 MiB |
| `msi/More of Dots_1.3.4_x64_en-US.msi` | 63.07 MiB |

The generated NSIS file list includes the independent replay engine, the Skia library, notices and WebView2 loader. The production frontend compiled its player worker successfully. Packaging does not establish that installation or installed playback works; those checks remain outstanding.

The subsequent Fahero 13 report exposed a separate match-format bug: numbered maps with `mode: "2v2"` were rejected before simulation even though the simulator already supports two players per color. The resolver now shares classic deployments with 2v2. A local Fahero 13 replay (filius / mykfree vs albaniaempire / yourwall) completed all 9,242 ticks after this correction. Sixteen engine regression checks pass, including classic/experimental/team switching across all 31 classic maps and preservation of teammate labels. This does not establish that every reported 1v1 failure has the same cause.

### Library compatibility gate

The follow-up audit found that the library still computed `playable` solely from whether a replay contained an inline map object. Its Play button rejected every numbered map before calling the engine, even after the engine gained the deployment catalog. The summary field and UI gate are now removed. Compatibility belongs to the engine shared by playback and recording; library summaries do not duplicate its rules. Existing cached `playable: false` fields are ignored on read and omitted on write, so re-importing files or deleting the index is unnecessary.

On 4 October 2026, 2,069 unique local replay files were inventoried from the app backups, desktop uploads, installed game's replays and Downloads. With the installed engine, 1,949 passed initial playback-state generation and first-frame offscreen video rendering; 120 were rejected for absent deployments. Of 664 number-only files, 544 were therefore incorrectly blocked by the library. All 23 Fahero 23 files passed both checks. This startup audit does not claim full-match accuracy. A classic Fahero 23 recording also passed the native export-queue integration check, producing a complete H.264 MP4 with audio. The browser check used a Fahero 23 summary explicitly containing the obsolete false flag and verified its enabled Play button and recording setup.

Evidence: `build/local-replay-audit/installed-results.json`, `recording-queue.log`, `fahero23-play-enabled.png` and `report.html`. The repeatable startup audit is `dev/parity/audit-local-replay-player.py` and accepts an inventory, engine path and installed game directory.

### Audio cue indexing

The native player previously read audio only when `audio` immediately followed `frame` in each compact state record. Adding compatibility metadata between those fields silently turned fighting and production cues into zeros, even though the simulator and video-export mixer still generated them. The reader now falls back to JSON header deserialization for other field orders and whitespace, including existing packed caches. Newly written states keep audio immediately after the frame number to retain fast indexing. Missing cues in older files remain silent.

Regression coverage checks live and packed records with compatibility metadata, reordered keys, whitespace, nested audio keys and missing cues. An existing cached replay excerpt containing 4,353 frames preserved all 2,162 fighting ticks and three producing-side cues through indexing, compression and reopening. All 64 native tests, 18 player tests and 16 engine tests passed. Playback speed still leaves clip pitch and duration unchanged.

## Rust engine, 29 October 2026

The engine was ported from C# (`engine/repsim`) to Rust (`engine/replay-sim`), with the same command line, outputs and render worker protocol, so the desktop host only changed the executable name. The C# engine served as the reference: it was matched against the original game builds, and the port reproduces it, including the historical rule profiles, avalanche funding, legacy production, deferred orders and the bit-exact Python and NumPy arithmetic. The Rust core in `E:\code\game_core` was not used as the base, because it follows a later revision of the game's rules and lacks motorised units and the historical profiles. Its techniques were adopted instead: territory sums are recomputed only in the cells a moved unit reaches, contours use dense tables, and unit pairs are found through a spatial grid. Each keeps the original order of floating-point operations.

The renderer, its text and video export use tiny-skia and the system's Arial Narrow read with ttf-parser, replacing SkiaSharp. The hosted player runs `engine/replay-sim-web`, a 1.3 MB WebAssembly module with plain exports, loaded by `src/player/wasm-engine.js`; the site build needs Rust's `wasm32-unknown-unknown` target instead of .NET.

Verification, with the C# engine as baseline:

| Check | Result |
| --- | --- |
| JSONL with render state, every 47th frame, all 2,557 local backup replays (`dev/parity/compare-engines.py`) | All identical, 473,822 records |
| The same for the 100 dev replays, every 9th frame | All identical |
| Playback chunk streams, every frame, 20 dev replays (`dev/parity/compare-engine-chunks.py`) | All identical |
| WebAssembly engine under Node against the native engine, two replays, every frame | Identical |
| The 47 engine tests, ported from the C# suite with the same recorded native values | Passed |
| Native host tests, plus the ignored stream indexing and export queue tests against the staged engine | Passed |
| Video frames against the C# exporter | Map, units, bars, flags and icons identical; text, front lines and order arrows differ at antialiased edges |
| Hosted player in a browser | A replay played and seeked to its end |

Timings on the development machine, idle:

| Replay | Frames | C# | Rust |
| --- | --- | --- | --- |
| `a94e5f713bfe`, playback chunks | 38,282 | 9.0 s | 2.1 s |
| `adeec401583c`, playback chunks | 36,000 | 8.9 s | 1.8 s |
| `062bbd0d57b5`, playback chunks | 55,335 | 42.3 s | 7.7 s |
| `e773a2509794`, 3,001 raw 1080p video frames, four render threads | 3,001 | 233 frames/s | 256 frames/s |

Video export is limited by drawing and encoding, so it is about as fast as before. The staged engine is a 2.3 MB executable instead of a self-contained .NET publication.

## Paused production and a faster engine, 12 December 2026

A side that sets its production rate to 0 still produces: the 1.5.1 core treats a rate of 0 as its lowest rate, 0.01, so a tank costs 40,000 and a paused side with more funds rolls a city and builds. The engine does the same (`MIN_PRODUCTION_RATE` in `economy.rs`, in both engines). On the 9-side free-for-all that showed it, the engine had parted from the core at frame 104,585, after 13 orders for units it never made; it now matches the core every 25 frames to its end (128,953). A sweep put the rate between 0.008 and 0.0101; 82 other replays with rate-0 commands play the same either way.

The engine was then made faster without changing what it simulates. Every step was checked against the previous build: a full-precision digest of every unit, the economy, the random state and the territory every 50 frames for 36 replays across versions and modes, the playback chunks of 9 replays byte for byte, and both free-for-alls in full. Labels are now placed every second rather than every third of a second, which is the only change to the frames. The main changes:

- Movement, combat and healing go through the living units only, with grids sorted by cell and id that combat reuses from movement.
- The territory sums again only the cells that changed units and cities reach, and decides owners only there; outlines are made again only for the columns that changed.
- Labels use the cell counts of each side for its box, and the economy's groups test points against polygons filed by bands of rows.
- The economy's groups keep each side's polygon index and nesting until its outline changes, and `python_hypot` settles its rounding in double-double arithmetic, falling back to exact integers only near a tie.
- The desktop engine runs the territory, the outlines and labels, and compression on their own threads. The browser does the same with four workers: the engine, the territory, the outlines and labels, and compression ([replay frame chunks](replay-frames.md#how-the-engine-writes-them)). Browsers without WebAssembly JS Promise Integration use two.

| 90-minute 10-player free-for-all, 162,213 frames | Before | After |
| --- | --- | --- |
| Desktop engine, all chunks | 82.6 s | 16.5 s |
| Hosted player in Chrome, all chunks | 124 s (under Node) | 18.5 to 19.4 s |

## Supply groups in 1.5.1.2, 14 December 2026

War of Dots 1.5.1.2 (released on Steam at 11:26 UTC on 14 December 2026) changed how the core finds a side's supply groups, but its replays still say version 1.5.1. Before, a group was one of the side's outlines, with the outlines inside it cut out, and units and cities were tested as points against them: a pocket of enemy territory was a group of its own, and a city or unit in a corner the outline cuts off a cell fell outside its piece. Since 1.5.1.2 a group is a piece of the side's 4-connected grid cells, numbered in the order of its first cell (x-major), and a unit or city belongs to the piece that holds its cell, or to none when the cell is another side's. Pockets are no longer groups, and what lies in them belongs to no group.

The engine finds groups the new way (`Territory::cell_groups`) for replays written from then on. It reads the time from the gzip header the game writes, which `parse_replay_bytes` puts in the replay's `recorded` field, so the rules follow when the replay was recorded. A match continued from a replay keeps the original's `recorded`, and new matches in the app are recorded now, so they play by the current rules. On the 16 replays recorded on the development machine since the update (1v1, world and free-for-alls of up to ten players, up to 29,762 frames), the engine had parted from the core as early as frame 572, which put many recorded orders on units it had already lost (10,801 in one six-player game). It now matches the installed core in every frame of all of them, and the 57 earlier replays play exactly as before.

An order's first point is the unit's position in the issuing player's game. Comparing it with positions over the preceding 60 frames helps locate sustained drift. An isolated outlier can occur even when the simulation matches the installed core. In two free-for-alls, one player's orders matched the earlier rules better than the new ones. Different client versions could explain that difference.

## Playback verification, 16 December 2026

The same game version, 1.5.1, appears on both sides of the update. An explicit positive recording time takes precedence over the gzip time. Without either, the player preserves the earlier rules. Recompressing a 1.4.1 game cannot switch its rules, and matches made by More of Dots that explicitly saved a recording time retain it. Setup and continued games preserve the original time even when the browser rewrites the file.

The regression test `playback_workers_use_the_recordings_supply_rules` checks both sides of the cutoff on a map with an isolated unit. It compares the desktop, single-threaded, split and hosted playback streams byte for byte. On two ten-player recordings, the number of orders more than three pixels away from their unit over 60 frames fell from 3,552 to 36 of 7,714 and from 6,926 to 16 of 12,094. Every one of these orders had a corresponding unit in the corrected playback stream. The first recording also matched the installed game core at 30-frame intervals through frame 28,215.

## King of the Mountain in 1.5.4, 1 January 2027

War of Dots 1.5.4 added the mode `king_of_the_mountain`. Its replays name an official map by number only, like classic ones, but the game changes the map before the match. The engine used to play them on the classic layout, with more units and no hill, so orders went to the wrong units from the start. `engine/replay-sim/src/hill.rs` now makes the same changes:

- The hill is a neutral city, added last. It goes on the 10 px cell whose squared distances (in cells) to each side's territory, squared and added up, are least; then nearest the middle of the map; then first column by column. A cell's territory is the side with the nearest unit or city, and a city starts with the side of its nearest unit. Cells of water, with more than 30% water within 8 cells (off the map counts as water), or within 84 px of a capital are left out.
- Units within 48 px and cities closer than 84 px to the hill are dropped, and mountains within 84 px become plains.
- Every side loses the same number of infantry, and of tanks: a fifth of the smallest side's, spread evenly from west to east. The unit nearest to each city stays.

In the match, a neutral city spreads influence like a side's city, and cells where it is strongest belong to no side. A side takes a point for each frame it holds the hill, and the first to 12,600 points (seven minutes) wins. Capitals and cities do not decide the match, and the hill pays like any other city. Movement, combat, supply and production are unchanged from 1.5.3. A map that already carries `objectives`, `neutral_cities`, `score_target` or `city_victory` is played as recorded. Custom games record the map as it was made, without these fields, so their setup is worked out the same way.

The setup matches the game's own for all 111 maps in its map table (units, cities, owners, capitals, production zones and the hill; terrain on all but map 101). `tests/data/king_of_the_mountain.json` holds the game's results for the 50 maps bundled with the engine. Map 101 has a strip at its right edge in an off-shade of green that the game gives no terrain, in every mode; its core stops with an error when a unit touches it, and the engine plays it as plains.

Three recorded games, two of eight players and one 1v1, were compared with the installed core. Units, money, city owners, borders and points agree in every sampled frame: every frame of the 1v1, every second and third frame of the others. So does the winner. In a few frames in which sides are paid, the engine's production zones still list a city lost since the last payment; they agree again in the next sample. Before the update, 185 of 193, 416 of 470 and 278 of 316 orders in the first 4,000 frames started away from their unit. Now 0, 5 and 0 do over the whole games, and the 5 are also away in the core.

The library and the site list the mode as King of the Hill, its name in the game's menus, by number of players (`KOTH 2P` to `KOTH 10P`, `src/replays/filters.ts` and `share/src/replay.js`). Shared replays indexed before are described again after `share/migrations/0015_king_of_the_hill.sql`.

Cached troop lines are made again only for these games: the app finds them by mode among its replay backups (`king-of-the-mountain.done`), and the site reads its kept 1.5.4 replays once (`kothChecked`).
