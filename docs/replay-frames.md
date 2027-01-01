# Replay frame chunks

The player reads simulated frames in chunks. The engine writes them with `--format binary` (the desktop app) or the WebAssembly module's `run` (the hosted player). Both hosts keep the chunks in memory exactly as written and pass one to the player when asked. Nothing is written to disk.

JSONL output (`--render-state`, the default format) is unchanged. It is used by the parity tools, and the player still opens `.repsim` and `.jsonl` files: their hosts group the records into chunks of JSON lines.

| Part | Reads and writes it |
|---|---|
| `engine/replay-sim/src/output.rs` | Writes the stream |
| `src-tauri/src/player.rs` | Desktop host: reads the stream, or a JSONL file |
| `src/player/web-engine.js`, `src/player/territory-worker.js`, `src/player/chunk-worker.js`, `src/player/deflate-worker.js`, `src/player/web-host.js` | Browser host: the same |
| `src/player/frames.js` | Reads the stream and the chunk header, decodes frames |

## Stream

All numbers are little-endian.

1. The 8 bytes `WODFRM1\n`.
2. Records: a `u8` kind, a `u32` payload length, then the payload.
   - Kind 1: the static record, as UTF-8 JSON. It is the first line of the JSONL output.
   - Kind 2: a chunk.

The first chunk holds frame 0 alone, so playback can start at once. Later chunks hold up to 60 frames. If the simulation fails, the frames before the failure are still written.

### How the engine writes them

The desktop engine simulates on one thread and hands the rest to three others: the territory (updated each tick from the units' cells; paying every 30 ticks waits for it), each frame's outlines and labels (from the grid's changes), and the deflating of each chunk. The chunks are written in order.

The browser does the same with four workers, each with its own copy of the module, and no shared memory between them. The engine worker runs `run(4)`: it sends each tick's territory work, in small batches, to the territory worker (`territory-worker.js`, `TerritoryHost` in `output.rs`), and when paying asks for groups it sends the question and is suspended until the answer comes back (WebAssembly JS Promise Integration). Each chunk record it writes holds the usual header, then a body of frame parts. The territory worker passes a territory state for each update to the chunk worker (`chunk-worker.js`), which pairs them with the frame parts (`Split`), makes the outlines and labels, and keeps a chunk waiting until its states have come. The deflate worker (`deflate-worker.js`) deflates the frames, and the chunk worker passes the finished chunks to the page in order.

A browser without JS Promise Integration uses two workers: the engine worker runs `run(3)`, whose chunk bodies hold the territory states too, and the chunk worker finishes them with `finish`. Every way writes the same bytes as one thread does (`chunks_are_the_same_with_threads_in_turn_and_split` in `tests/compatibility.rs`).

## Chunk

| Field | Type |
|---|---|
| Encoding | `u8`: 4 compact binary frames (replay-sim), 1 binary frames (mass-sim), 2 JSON lines, 3 lite live frames (mass-sim) |
| Frame count `n` | `u32` |
| Frame numbers | `n` × `u32` |
| Units in combat (sound cue) | `n` × `u32` |
| Sides that produced a unit (sound cue, bit per side) | `n` × `u32` |
| Frames | raw deflate, to the end of the payload |

Hosts index the header and never inflate the frames. `replay_chunk { index }` returns the chunk that holds frame `index`, preceded by a `u32` with the index of its first frame.

JSON lines are the JSONL state records separated by `\n`.

## Binary frames

The first frame of a chunk is complete. Each later frame stores paths, contours and the economy only when they differ from the previous frame of the same chunk, so a chunk is always decoded from its start.

Each frame:

| Field | Type |
|---|---|
| Frame number | `u32` |
| Unit count | `u16`, living units only |
| Units | see below |
| Death count | `u16` |
| Deaths | `u32` frame, `u8` color, `u8` type, `u8` ship, `f32` x, `f32` y |
| Changes | `u8`: 1 contours follow, 2 core follows |
| Contours | `u8` sides; per side `u16` polygons; per polygon `u32` points of `f64` x, y |
| Core | `u32` length, UTF-8 JSON |

A unit is `u16` id, `u8` color, `u8` type, `u8` flags (1 ship, 2 in city, 4 healing), `u8` terrain, `u16` water timer, `u16` ship timer, `f32` x and y, `f64` health, `f32` maximum health, `f32` morale, `f32` pairs for facing, first visual direction and visual direction, `f32` first and second vibration. Then `u16` path length followed by `f32` x, y pairs, or `0xFFFF` when the path is the one written for that unit earlier in the chunk.

### Compact binary frames (4)

The engine writes these since the 1.5.1 update; the player reads both. They differ from binary frames (1) in three ways:

- After its `u16` id, each unit has a `u8`: 1 when its record equals its previous one in the chunk, and nothing else follows before the path; 0 when the record follows.
- In a unit record, the six direction components are `i16` counts of 1/32767 and the two vibrations are `i8` counts of 1/1.5 (they are -1, 0 or 1 over 1.5).
- Contours: `u8` sides, then for each side a `u8`: 0 when the side's outline is the one written earlier in the chunk, 1 when it follows. Points are `i16` counts of 2.5 px: every contour point is a multiple of 2.5, so they stay exact.

On the 10-player replay these frames are about a quarter of the size of binary frames (1). Outlines are extracted again only for the sides whose cells changed.

Types are `infantry`, `tank`, `motorised`. Terrains are `plain`, `forest`, `sand`, `river`, `mountain`, `bridge`, `hill`, `snow`, `mud`, `city`.

Health and contour points keep full precision: health picks a unit's sprite at exact thresholds, and front lines match contour vertices shared by neighbouring sides. Everything else only positions drawings and is stored as `f32`.

The complete frame of a chunk lists the deaths of the last 100 frames. Later frames list only new deaths. The player draws a death for 75 frames.

The core JSON holds `economy.fields` (`zrtyz`, `zasdxz`, `industrial_zone`, `city_enc`), `troop_casualties`, `strength`, `capitals`, `city_colors` (-1 for a city no side holds) and `centres`, each side's label point in world pixels or null. King of the Mountain games add `hill`: the objectives' `cities`, the `target` in points, their `holders`, and each side's points `before` frame `since`. A side's points at a later frame are its points before, plus one per frame since and hill held, so the core changes only when a hill does. City positions come from the static record. Labels are placed every 30 territory updates (a second) for the sides whose cells changed since; the game places them as its territory changes.

`decodeChunk` in `src/player/frames.js` rebuilds the same state records as the JSONL output, limited to the fields the player draws.

## Measurements

On 20 October 2026, on the development machine, with a 43,350-frame replay:

| | JSONL | Chunks |
|---|---|---|
| Output | 1,233 MB | 36 MB |
| Desktop engine | 15.6 s (34.4 s before the territory and contour caches) | 7.9 s |
| WebAssembly engine under Node | 53 s (163 s before) | 24.7 s |

On 12 December 2026, with the 1.5.1 10-player free-for-all `replay_84962537351.rep` (162,213 frames, a 90-minute game):

| | Before | After |
|---|---|---|
| Desktop engine, all chunks | 82.6 s | 16.5 s |
| WebAssembly engine in Chrome, four workers, all chunks | 124 s (under Node) | 18.5 to 19.4 s |
| WebAssembly engine in Chrome, two workers, all chunks | 124 s (under Node) | about 23 s |

Both write the same frames as before, except labels placed every second instead of every third of a second.

Across 90 dev replays the chunks took 842 MB against 22.9 GB of JSONL. For each of those replays, every field listed above matched the JSONL output of the same build after decoding. Positions, morale and directions match to float32 precision. Front lines moved by less than 0.001 px.

## Troop lines

Replay cards draw each side's troops over the whole match. The desktop app gets them from `--format troops`, which runs the simulation without render state and writes one JSON line: `{"frames": end, "every": 30, "strength": [[...], ...]}`. Each series holds a side's `strength` (troops in hundreds) at every 30th frame. The app averages each series into at most 30 points and appends them to `media-cache/replay-troops/lines.jsonl`, one `{"h": sha256, "s": sides}` per line. The library reads that file whole before building the first cards, so lines are there as cards scroll in. Replays missing from it are simulated when their cards appear, then the rest of the library, two replays at a time at below normal priority.

The hosted site draws the same lines. Tournament replays are simulated once when the site is built and kept in each tournament's `tournament.json`, which the link preview images also read. A visitor's own replays are simulated in a worker with the WebAssembly module's `run(2)` and kept with the replay in IndexedDB.
