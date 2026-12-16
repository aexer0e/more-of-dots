import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions } from "miniflare";

const script = buildSync({
  entryPoints:[fileURLToPath(new URL("../src/drafting.js",import.meta.url))],
  bundle:true, format:"esm", write:false,
}).outputFiles[0].text;

export const journals = ["journal","samples","tests"];
export function draftingOptions(code, resourcePersistencePath, databases = journals) {
  return convertV4MiniflareOptions({
    modules:true, script, compatibilityDate:"2026-10-01",
    bindings:code ? { DRAFT_ACCESS_CODE:code } : {},
    durableObjects:{ DRAFT_GATE:{ className:"DraftGate",useSQLite:true } },
    d1Databases:databases, resourcePersistencePath,
  });
}
