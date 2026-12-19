// The Worker captures only a finished canvas. This page reads the same public
// recordings as the player and never accepts a caller-supplied resource URL.
import { CARD_VERSION, cardCanvas, openingLayout } from "./card.js";
import { officialMap } from "../shared/official-map.js";
import { fetchShared } from "./share.js";

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error("Missing preview data");
  return response.json();
}

async function render() {
  const params = new URLSearchParams(location.search);
  const id = params.get("id");
  const draft = /^[0-9a-f-]{36}$/.test(id);
  if ((!draft && !/^[0-9a-f]{16}$/.test(id)) || params.get("v") !== String(CARD_VERSION)) return;
  const [details, replay] = await Promise.all([
    json("./og/" + (draft ? "draft" : "r") + "/" + id + ".json"),
    draft ? fetch("./api/drafts/" + id + ".rep").then(r => r.blob()) : fetchShared(id),
  ]);
  if (!replay) throw Error("Replay unavailable");
  const opening = await openingLayout(replay);
  let picture;
  if (!opening.map?.map_surface) {
    const file = officialMap(opening.ref ?? opening.map?.path, new Set(await json("./maps/index.json")));
    if (!file) throw Error("Unknown official map");
    picture = "./maps/" + file;
  }
  const canvas = await cardCanvas({ ...details, opening, picture }, "./", true);
  canvas.id = "ready";
  document.body.append(canvas);
}

render().catch(error => console.error("Could not draw preview", error));
