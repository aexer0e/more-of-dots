// Keeps the territory of a replay the engine worker simulates (web-engine.js, engine
// run mode 4) with a copy of the engine of its own: applies the batches of work the
// engine sends, passes a territory state for each update to the chunk worker
// (chunk-worker.js), and answers the engine when paying asks for groups.
import { loadEngine } from "./wasm-engine.js";

self.addEventListener("message", async ({ data: { engine: port, states, base } }) => {
  // A failure goes to the chunk worker, which ends the replay with it.
  const fail = (error) => states.postMessage({ error: String(error?.message ?? error) });
  try {
    // Revalidated, as the engine worker fetches it: both use the same release.
    const wasm = await fetch(`${base}engine/replay-sim.wasm`, { cache: "no-cache" });
    if (!wasm.ok) throw new Error("The replay engine could not be loaded.");
    const engine = await loadEngine(await wasm.arrayBuffer(), (bytes) => states.postMessage(bytes.buffer, [bytes.buffer]));
    // The port holds the engine's batches until it is listened to.
    port.onmessage = ({ data }) => {
      try {
        const answer = engine.territoryFeed(new Uint8Array(data));
        if (answer) port.postMessage(answer.buffer, [answer.buffer]);
      } catch (error) {
        fail(error);
      }
    };
  } catch (error) {
    fail(error);
  }
});
