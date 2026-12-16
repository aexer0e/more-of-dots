// Build locally with VITE_DRAFT_PREVIEW=1 and npm run build:site. Only local Miniflare bindings.
import { Miniflare } from "miniflare";
import { maxReplayBytes } from "../../src/shared/draft-replay.js";
import { preview } from "vite";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { draftingOptions, journals } from "./drafting-worker.mjs";

let code = "";
try {
  code = parseEnv(readFileSync(new URL("../.dev.vars.drafting", import.meta.url), "utf8")).DRAFT_ACCESS_CODE || "";
} catch { /* Read-only when not configured. */ }
const mf = new Miniflare(draftingOptions(code, ".wrangler/drafting"));
for (const key of journals) {
  const db = await mf.getD1Database(key);
  await db.exec("CREATE TABLE IF NOT EXISTS games (id INTEGER PRIMARY KEY, saved INTEGER NOT NULL, map TEXT NOT NULL, label TEXT NOT NULL, winner INTEGER NOT NULL, players TEXT NOT NULL)");
}

async function results(req, res) {
  const headers = new Headers();
  for (const name of ["origin", "authorization", "content-type"]) {
    if (req.headers[name]) headers.set(name, req.headers[name]);
  }
  // Trust only the loopback socket, never an incoming forwarding header.
  headers.set("CF-Connecting-IP", req.socket.remoteAddress);
  let body;
  if (req.method === "POST") {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxReplayBytes + 65536) throw Error();
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  }
  const response = await mf.dispatchFetch("http://localhost:4187" + req.url, { method:req.method, headers, body });
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  if (response.headers.has("Retry-After")) res.setHeader("Retry-After", response.headers.get("Retry-After"));
  res.statusCode = response.status;
  res.end(await response.text());
}

const server = await preview({
  configFile: false, build: { outDir: "build/site" },
  preview: { host: "localhost", port: 4187, strictPort: true },
  plugins: [{ name: "drafting-preview", configurePreviewServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = req.url.split("?")[0];
      if (path === "/drafting") {
        res.setHeader("Content-Type", "text/html");
        return res.end(readFileSync("build/site/index.html","utf8").replace("<head>", '<head><base href="/">'));
      }
      if (!path.startsWith("/draft-results/")) return next();
      results(req, res).catch(() => res.writeHead(400).end("{}"));
    });
  }}],
});
server.printUrls();
