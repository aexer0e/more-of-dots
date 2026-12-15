// The battlefield a map's terrain image is played on, as the engine sizes it
// (world_size in engine/replay-sim/src/replay.rs).

/** The large free-for-all maps' terrain size, which plays at its own size. */
export const LARGE_MAP = [3840, 2160];

/** A 960-wide terrain plays on 1600 x 900, a 3840-wide one on 3840 x 2160 and any other on 1920 x 1080. */
export function worldSize(width) {
  return width === 960 ? [1600, 900] : width === LARGE_MAP[0] ? [...LARGE_MAP] : [1920, 1080];
}
