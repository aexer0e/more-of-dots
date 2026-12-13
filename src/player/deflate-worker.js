// Deflates the frames of the chunks the chunk worker finishes (chunk-worker.js),
// in order, with a copy of the engine of its own: the last part of making a chunk
// moves here so the chunk worker keeps up with the engine.
import { loadEngine } from "./wasm-engine.js";

self.addEventListener("message", async ({ data: { port, base } }) => {
  const fail = (error) => port.postMessage({ error: String(error?.message ?? error) });
  try {
    const wasm = await fetch(`${base}engine/replay-sim.wasm`, { cache: "no-cache" });
    if (!wasm.ok) throw new Error("The replay engine could not be loaded.");
    let deflated = null;
    const engine = await loadEngine(await wasm.arrayBuffer(), (bytes) => (deflated = bytes));
    port.onmessage = ({ data }) => {
      try {
        engine.deflate(new Uint8Array(data));
        port.postMessage(deflated.buffer, [deflated.buffer]);
      } catch (error) {
        fail(error);
      }
    };
  } catch (error) {
    fail(error);
  }
});
