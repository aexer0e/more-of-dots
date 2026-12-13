// Passes the engine worker's records (web-engine.js) on to the page in order,
// finishing the chunks it wrote raw (engine run modes 3 and 4): their outlines and
// frames are made here, with a second copy of the engine, while the engine worker
// simulates, so a replay buffers sooner. In mode 4 the territory states come from
// the territory worker (territory-worker.js), and a chunk waits here until its
// states have come; the frames are then deflated in a worker of their own
// (deflate-worker.js).
import { chunkHeader } from "./frames.js";
import { loadEngine } from "./wasm-engine.js";

let engine = null,
  output = [];

async function finisher(base) {
  // Revalidated, as the engine worker fetches it: both use the same release.
  const wasm = await fetch(`${base}engine/replay-sim.wasm`, { cache: "no-cache" });
  if (!wasm.ok) throw new Error("The replay engine could not be loaded.");
  return loadEngine(await wasm.arrayBuffer(), (bytes) => output.push(bytes));
}

const joined = (head, parts) => {
  const result = new Uint8Array(head.length + parts.reduce((total, part) => total + part.length, 0));
  result.set(head);
  let at = head.length;
  for (const part of parts) result.set(part, at), (at += part.length);
  return result;
};

self.addEventListener("message", async ({ data: { port, base, states, deflate } }) => {
  let failed = false;
  try {
    engine = await finisher(base);
    if (deflate) engine.deflateElsewhere();
  } catch (error) {
    failed = String(error?.message ?? error);
  }
  const fail = (error) => {
    if (failed === true) return;
    failed = true;
    postMessage({ kind: "done", error: String(error?.message ?? error) });
  };
  // The engine's records, in order; a hosted chunk at their head can wait for its
  // territory states.
  const records = [];
  // What goes to the page, in order; a chunk waits here while it is deflated.
  const outbox = [];
  let waiting = false;
  const send = () => {
    while (outbox.length && outbox[0].message) {
      const { message } = outbox.shift();
      postMessage(message, message.kind === "chunk" ? [message.payload.buffer] : []);
    }
  };
  const ready = (item, frames) => {
    if (!deflate) {
      outbox.push({ message: { kind: "chunk", payload: joined(item.head, frames) } });
      return;
    }
    const entry = { head: item.head, message: null };
    outbox.push(entry);
    const whole = joined(new Uint8Array(0), frames);
    deflate.postMessage(whole.buffer, [whole.buffer]);
  };
  const pump = () => {
    while (records.length) {
      const data = records[0];
      if (data.kind === "chunk" && data.hosted) {
        if (!waiting) {
          const header = chunkHeader(data.payload);
          data.head = data.payload.subarray(0, header.data);
          output = [];
          waiting = true;
          if (!engine.begin(data.payload.subarray(header.data))) return;
        } else if (!engine.resume()) return;
        waiting = false;
        ready(data, output);
        output = [];
      } else if (data.kind === "chunk" && data.raw) {
        const header = chunkHeader(data.payload);
        output = [];
        engine.finish(data.payload.subarray(header.data));
        outbox.push({ message: { kind: "chunk", payload: joined(data.payload.subarray(0, header.data), output) } });
        output = [];
      } else outbox.push({ message: data });
      records.shift();
    }
  };
  const guard = (action) => {
    if (failed) return fail(failed);
    try {
      action();
      send();
    } catch (error) {
      fail(error);
    }
  };
  if (states)
    states.onmessage = ({ data }) =>
      guard(() => {
        if (data.error) throw new Error(data.error);
        engine.addStates(new Uint8Array(data));
        pump();
      });
  if (deflate)
    deflate.onmessage = ({ data }) =>
      guard(() => {
        if (data.error) throw new Error(data.error);
        // Deflated in the order they were sent.
        const entry = outbox.find((entry) => entry.head && !entry.message);
        entry.message = { kind: "chunk", payload: joined(entry.head, [new Uint8Array(data)]) };
      });
  // The port holds the engine's records until it is listened to.
  port.onmessage = ({ data }) =>
    guard(() => {
      records.push(data);
      pump();
    });
});
