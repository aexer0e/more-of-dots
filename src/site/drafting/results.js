import { pager } from "../pager.js";
import { mapCodeLabel } from "../../shared/map-codes.js";
import { SIDE_HEX, SIDE_LABELS } from "../../shared/sides.js";
import { canRecord, standings } from "./stats.js";
import { endpoint } from "./preview.js";
import { pastGames, remember, releaseMaps, modal, prepare, attachment, thumbnail } from "./matches.js";
import { fetchShared, thumbLink } from "../share.js";
import { allowsDraw, DRAW, maxReplayBytes, draftTroops, historySamples, cardSamples } from "../../shared/draft-replay.js";
import { drawCard } from "../card.js";
import { identityPicture, publishedMaps, queuedTroops } from "../sharing.js";

async function draftCard(record, game, troops) {
  const base = new URL(import.meta.env.BASE_URL, document.baseURI).href;
  const picture = record.thumb ?? identityPicture(record.map, await publishedMaps());
  return drawCard({
    replay: record.blob, picture, players: record.names, frames: record.frames,
    draft: game.players, mapKey: game.map, label: game.label, troops
  }, base);
}

const teams = ["Blue","Red"];
const esc = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rate = (wins, games) => games ? Math.round(100 * wins / games) + "%" : "–";
const dot = side => `<i style="background:${SIDE_HEX[side]}" title="${SIDE_LABELS[side]}"></i>`;

const columns = { name:"Player", games:"Games", wins:"Wins", rate:"Win %" };
const pageSize = 20;
const mostLeast = 9;
const lastPage = total => Math.max(0, Math.ceil(total / pageSize) - 1);
// The handle's centre stays half its width inside either end of the track.
const leastFill = least => `calc(var(--thumb) / 2 + (100% - var(--thumb)) * ${least / mostLeast})`;
function playerRows(people, page, least) {
  if (!people.length) return `<tr><td colspan="4" class="rs-none">No players with ${least} or more games.</td></tr>`;
  const start = page * pageSize;
  return people.slice(start, start + pageSize).map((p, i) => {
    const metric = (overall, captain) => `<td>${overall}${p.led ? ` <small>(${captain})</small>` : ""}</td>`;
    return `<tr><td><span class="rs-rank">${start + i + 1}.</span> <bdi>${esc(p.name)}</bdi></td>
      ${metric(p.games, p.led)}
      ${metric(p.wins, p.wonAsCaptain)}
      ${metric(rate(p.wins, p.games - (p.unknown ?? 0)), rate(p.wonAsCaptain, p.led))}</tr>`;
  }).join("");
}

function statistics(games, column, ascending, page, least) {
  const { people, maps } = standings(games, column, ascending, least);
  if (!maps.size) return "<section><h2>Leaderboard</h2><p>Save a game to see player and map stats.</p></section>";
  const headers = Object.entries(columns).map(([key, label]) => `
    <th scope="col"${key === column ? ` aria-sort="${ascending ? "ascending" : "descending"}"` : ""}>
      <button type="button" data-result="sort-${key}">${label}<svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14">
        <path d="M8 2v12m-5-5 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg></button>
    </th>`).join("");
  const ranking = `<div class="rs-scroll"><table aria-label="Leaderboard"><thead><tr>${headers}</tr></thead>
    <tbody>${playerRows(people, page, least)}</tbody></table></div>`;
  return `<section class="stack rs-overall"><div class="section-head"><h2>Leaderboard</h2><span class="spacer"></span>
      <label class="rs-least">Minimum games
        <span class="length-slider"><span class="length-track"></span><span class="length-fill" style="width:${leastFill(least)}"></span>
          <input type="range" name="least" min="0" max="${mostLeast}" step="1" value="${least}"></span>
        <output>${least}</output></label></div>
    <div class="rs-board"><div class="rs rs-ranking">${ranking}</div>
      ${pager({page},people.length,pageSize,"Leaderboard pages")}
    </div>
    <div class="section-head"><h2>Map statistics</h2></div><div class="tournament-cards">
    ${[...maps].map(([id,m]) => `<article class="tournament-card" aria-label="${esc(mapCodeLabel(id,m.label))}">
      <div class="cover"><img class="rs-map-image" data-map="${esc(id)}" alt="">
        <div class="rs-map-labels">${colourStats(m)}</div>
      </div>
      <div class="body"><b>${esc(mapCodeLabel(id,m.label))}</b><span class="note">Played ${m.games} ${m.games === 1 ? "time" : "times"}</span></div>
    </article>`).join("")}</div></section>`;
}

function colourStats(map) {
  return [...map.colours].sort(([a],[b]) => a-b).map(([side,c]) => {
    const percent = rate(c.wins,c.games);
    const label = `${SIDE_LABELS[side]}: ${c.wins} ${c.wins === 1 ? "win" : "wins"}, ${percent}`;
    return `<span data-side="${side}" role="img" aria-label="${label}" title="${label}">${dot(side)}${c.wins}W <strong>${percent}</strong></span>`;
  }).join("");
}

// Review only the differing rows. Work on a copy so cancelling never edits the draft.
async function reviewReplay(parent, entry, draft, replay) {
  const players = replay.names.map((name,side) => ({
    name, side, team:draft.find(p => p.side === side)?.team,
  }));
  const changes = [];
  const row = (title, before, after, extra = "") =>
    `<tr><th scope="row">${title}</th><td><bdi>${esc(before ?? "—")}</bdi></td><td><bdi>${esc(after ?? "—")}</bdi>${extra}</td></tr>`;
  if (replay.mapChanged) changes.push(row("Map",entry.label,replay.label));
  const assign = players.some(p => p.team == null) || teams.some((_,i) => !players.some(p => p.team === i));
  for (let side = 0; side < SIDE_LABELS.length; side++) {
    const old = draft.find(p => p.side === side), next = players[side];
    if (old?.name === next?.name && !(assign && next)) continue;
    const title = dot(side) + SIDE_LABELS[side];
    const select = assign && next ? `<select aria-label="${SIDE_LABELS[side]} team" data-side="${side}">
      <option value="">Choose team</option>${teams.map((t,i) => `<option value="${i}" ${i === next.team ? "selected" : ""}>${t}</option>`).join("")}</select>` : "";
    changes.push(row(title, old?.name, next?.name, select));
  }
  if (!changes.length) return players;
  const popup = modal("Data mismatch", `<p>${replay.mapChanged ? "The replay uses a different map. " : ""}Saving uses the replay’s map and names. Teams and captains follow starting colours.</p>
    <table><thead><tr><th>Field</th><th>Draft</th><th>Replay</th></tr></thead><tbody>${changes.join("")}</tbody></table>
    ${assign ? "<p>Assign every replay colour to a team. Both teams must have players.</p>" : ""}
    <footer><button class="btn" type="button" data-cancel>Choose another</button>
    <button class="btn btn-primary" type="button" data-use>Use replay anyway</button></footer>`);
  popup.classList.add("rs-review");
  const use = popup.querySelector("[data-use]");
  const update = () => {
    use.disabled = players.some(p => p.team == null) || teams.some((_,i) => !players.some(p => p.team === i));
  };
  popup.onchange = ({target}) => {
    players[Number(target.dataset.side)].team = target.value === "" ? null : Number(target.value);
    update();
  };
  update();
  const dismiss = () => popup.close();
  parent.addEventListener("close",dismiss);
  popup.querySelector("[data-cancel]").onclick = dismiss;
  use.onclick = () => popup.close("use");
  return new Promise(resolve => popup.addEventListener("close", () => {
    parent.removeEventListener("close",dismiss);
    resolve(popup.returnValue === "use" ? players : null);
  }, {once:true}));
}

export function journal(render) {
  let page = 0, column = "rate", ascending = false, least = 4, retryAt = 0;
  let games = [], dialog, message = "", ticket = 0;
  async function refresh() {
    const request = ++ticket;
    try {
      const list = await pastGames();
      if (request !== ticket) return;
      games = list;
      page = Math.min(page, lastPage(standings(games, column, ascending, least).people.length));
    } catch { message = "Match history unavailable."; }
    render(games);
  }
  function fillBoard(board) {
    const { people } = standings(games, column, ascending, least);
    board.querySelector("tbody").innerHTML = playerRows(people, page, least);
    board.querySelector(".pager")?.remove();
    board.insertAdjacentHTML("beforeend", pager({page}, people.length, pageSize, "Leaderboard pages"));
  }
  function input({target}) {
    if (target.name !== "least") return;
    least = Number(target.value);
    page = 0;
    const label = target.closest(".rs-least");
    label.querySelector("output").value = least;
    label.querySelector(".length-fill").style.width = leastFill(least);
    fillBoard(label.closest("section").querySelector(".rs-board"));
  }
  function click(button, entry, draft, sides) {
    const action = button.dataset.result;
    const board = button.closest(".rs-board");
    if (board) {
      if (action?.startsWith("sort-")) {
        const key = action.slice(5);
        ascending = column === key ? !ascending : key === "name";
        column = key;
        page = 0;
        board.querySelector("[aria-sort]")?.removeAttribute("aria-sort");
        button.closest("th").setAttribute("aria-sort", ascending ? "ascending" : "descending");
      } else {
        page = Number(button.dataset.page);
      }
      fillBoard(board);
      if (button.hasAttribute("data-page")) {
        board.querySelector("th button").focus({preventScroll:true});
        board.closest("section").querySelector("h2").scrollIntoView({block:"start"});
      }
      return;
    }
    if (!canRecord(draft, sides)) return;
    const original = sides.map(side => ({side, name:draft.names[side].trim(), team:draft.sides[side]}));
    let players = original;
    dialog = modal("Record result", `<form>
      <p><span class="rs-map-title">${esc(entry.label)}</span> · <span class="rs-count">${players.length}</span> players</p>
      <div class="rs-teams">${teams.map((team,t)=>`<label class="rs-${t}">${team} captain
        <select required name="captain${t}"><option value="">Choose captain</option>
        ${players.filter(p=>p.team===t).map(p=>`<option value="${p.side}">${esc(p.name || SIDE_LABELS[p.side])}</option>`).join("")}</select></label>`).join("")}</div>
      <fieldset><legend>Result</legend>${teams.map((team,t)=>`<label class="rs-${t}"><input required type="radio" name="winner" value="${t}"> ${team}</label>`).join("")}
        <label><input type="radio" name="winner" value="${DRAW}" aria-describedby="rs-draw-note"> Draw</label>
        <small id="rs-draw-note">Draws stay in Past matches and don’t count toward any statistics.</small>
      </fieldset>
      <div class="rs-source" role="group" aria-label="Replay">
        <div class="rs-source-head">
          <label for="rs-link">Replay</label>
          <button type="button" class="rs-method" aria-controls="rs-link rs-file">Upload file</button>
        </div>
        <input id="rs-link" required name="link" type="url" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"
          aria-label="More of Dots replay link" placeholder="https://aexer0e.dev/wod-replay-player/r/…">
        <input id="rs-file" disabled hidden name="file" type="file" accept=".rep" aria-label="Replay file (.rep)">
        <div role="status" class="rs-replay-status"></div>
      </div>
      <label class="rs-access">Access code
        <input type="password" required maxlength="128" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="rs-save-status">
      </label>
      <div id="rs-save-status" role="status"></div>
      <button type="submit" disabled class="btn btn-primary">Save game</button>
    </form>`);
    dialog.classList.add("rs-record");
    dialog.dataset.map = entry.key;
    const current = dialog, form = current.querySelector("form"), status = form.querySelector("#rs-save-status");
    const access = form.querySelector("input[type=password]");
    const save = form.querySelector('button[type="submit"]');
    const method = form.querySelector(".rs-method");
    const { file, link, captain0, captain1, winner } = form.elements;
    const draw = form.querySelector(`[name=winner][value="${DRAW}"]`);
    function updateDraw() {
      draw.disabled = draw.parentElement.hidden = !allowsDraw(players);
      if (draw.disabled) draw.checked = false;
      form.querySelector("#rs-draw-note").hidden = !draw.checked;
    }
    updateDraw();
    const replayStatus = form.querySelector(".rs-replay-status");
    function setRoster(roster) {
      players = roster;
      updateDraw();
      current.dataset.map = record?.map ?? entry.key;
      form.querySelector(".rs-map-title").textContent = record?.label ?? entry.label;
      form.querySelector(".rs-count").textContent = players.length;
      for (const [team, select] of [captain0,captain1].entries()) {
        const selected = select.value;
        select.replaceChildren(new Option("Choose captain",""));
        for (const p of players) {
          if (p.team === team) select.add(new Option(p.name,String(p.side)));
        }
        select.value = selected;
        if (!select.value) select.selectedIndex = 0;
      }
    }
    let timer, validation = 0, record = null, saving = false;
    function updateSave() {
      save.disabled = saving || access.disabled || !access.value.trim() || !record ||
        !canRecord(draft, sides) || !captain0.value || !captain1.value || !winner.value;
    }
    method.onclick = () => {
      const upload = file.hidden;
      file.disabled = file.hidden = !upload;
      link.disabled = link.hidden = upload;
      file.required = upload;
      link.required = !upload;
      method.textContent = upload ? "Paste link" : "Upload file";
      const field = upload ? file : link;
      form.querySelector(".rs-source-head label").htmlFor = field.id;
      field.focus();
      void validateReplay();
    };
    async function validateReplay() {
      const request = ++validation;
      const upload = !file.hidden;
      if (record) { record = null; setRoster(original); }
      updateSave();
      replayStatus.textContent = "";
      replayStatus.classList.remove("ready");
      let source = file.files[0];
      if (upload ? !source : !link.value.trim()) return;
      try {
        replayStatus.textContent = "Checking replay…";
        if (!upload) {
          const url = URL.parse(link.value);
          const id = url?.origin === "https://aexer0e.dev"
            ? url.pathname.match(/^\/wod-replay-player\/r\/([a-f0-9]{16})\/?$/i)?.[1]
            : url?.origin === location.origin && url.pathname.match(/^\/r\/([a-f0-9]{16})\/?$/i)?.[1];
          if (!id || url.username || url.password) throw Error("Paste a More of Dots replay link ending in /r/ and the replay ID.");
          const blob = await fetchShared(id.toLowerCase());
          if (!blob) throw Error("Replay no longer available.");
          source = new File([blob],id+".rep");
        }
        if (!/\.rep$/i.test(source.name) || !source.size) throw Error("Choose a nonempty .rep file.");
        if (source.size > maxReplayBytes) throw Error("Choose a replay no larger than 32 MB.");
        const active = () => current.open && request === validation;
        if (!active()) return;
        const checked = await prepare({map:entry.key}, source, entry);
        if (!active()) return;
        const roster = await reviewReplay(current,entry,original,checked);
        if (!active()) return;
        if (!roster) {
          const field = upload ? file : link;
          field.value = "";
          replayStatus.textContent = "";
          field.focus();
          return;
        }
        record = checked;
        setRoster(roster);
        replayStatus.textContent = "Replay ready";
        replayStatus.classList.add("ready");
      } catch (error) {
        if (request === validation) replayStatus.textContent = error.message;
      }
      updateSave();
    }
    form.oninput = e => {
      if (e.target.name === "winner") updateDraw();
      if (e.target === link || e.target === file) void validateReplay();
      else updateSave();
    };
    current.addEventListener("close", () => {
      clearTimeout(timer);
      access.value = "";
    });
    function countdown() {
      save.disabled = access.disabled = true;
      access.value = "";
      function tick() {
        const remaining = Math.ceil((retryAt - Date.now()) / 1000);
        if (remaining > 0) {
          status.textContent = `Incorrect code. Try again in ${remaining}s.`;
          timer = setTimeout(tick, Math.max(1, retryAt - Date.now() - (remaining - 1) * 1000));
        } else {
          access.disabled = false;
          updateSave();
          status.textContent = "Enter the access code again.";
          access.focus();
        }
      }
      tick();
    }
    if (retryAt > Date.now()) countdown();
    form.onsubmit = async event => {
      event.preventDefault();
      updateSave();
      if (save.disabled) return;
      const selected = record;
      saving = true;
      updateSave();
      try {
        const game = {map:selected.map,label:selected.label,winner:Number(winner.value),
          players:players.map(({side,name,team}) => ({side,name,team,captain:side === Number(form.elements["captain"+team].value)}))};
        const body = new FormData();
        body.append("game",JSON.stringify(game));
        body.append("replay",selected.blob,selected.name);
        status.textContent = "Saving…";
        ++ticket;
        // The password has no form name. It never joins the game, query, or browser journal.
        const token = /^[A-Za-z0-9_-]{1,128}$/.test(access.value) ? access.value : "!";
        access.value = "";
        access.disabled = true;
        // A missing preview must never prevent recording a match.
        status.textContent = "Preparing match preview…";
        const troops = await queuedTroops(selected);
        const history = draftTroops(game.players, troops, historySamples);
        if (history) {
          body.append("troops", JSON.stringify(history));
          body.append("cardTroops", JSON.stringify(draftTroops(game.players, troops, cardSamples)));
        }
        const card = await draftCard(selected, game, troops).catch(() => null);
        if (card) body.append("card", card, "preview.jpg");
        status.textContent = "Saving…";
        const res = await fetch(endpoint, {
          method:"POST", redirect:"error", cache:"no-store", credentials:"omit",
          headers:{Authorization:"Bearer " + token}, body,
        }).catch(() => { throw Error("Could not reach the match service."); });
        if (res.status === 403 || res.status === 429) {
          retryAt = Date.now() + (Number(res.headers.get("Retry-After")) || 3) * 1000;
          if (current.open) countdown();
          return;
        }
        if (res.status === 422) throw Error("The server could not verify this replay. Check the map and players.");
        if (res.status === 503) throw Error("Recording is unavailable. Check the server configuration.");
        if (!res.ok) throw Error("Could not save the result.");
        games = await pastGames(await res.json());
        const saved = games.find(g => !g.sharedId && g.map === game.map && g.winner === game.winner && JSON.stringify(g.players) === JSON.stringify(game.players));
        message = "Game saved.";
        try {
          remember(saved,selected.mapChanged ? "" : entry.picture || (entry.latest && thumbLink(entry.latest)));
          await attachment(saved,{...selected, teamTroops:history});
          await thumbnail(saved,selected).catch(() => {});
        } catch { message = "Game saved. Could not store the replay in this browser."; }
        current.close();
        render(games);
      } catch (error) {
        status.textContent = error.message;
        access.disabled = false;
      } finally {
        saving = false;
        updateSave();
      }
    };
  }
  function refreshLabels() {
    for (const img of document.querySelectorAll("#draft-stats .rs-map-image")) {
      const card = img.closest("article");
      const game = games.find(g => g.map === img.dataset.map);
      if (!game) continue;
      const label = mapCodeLabel(game.map,game.label);
      card.setAttribute("aria-label",label);
      card.querySelector(".body b").textContent = label;
    }
    const title = dialog?.querySelector(".rs-map-title");
    if (title) title.textContent = mapCodeLabel(dialog.dataset.map,title.textContent);
  }
  return { refreshLabels, refresh, click, input, dispose:releaseMaps, close:()=>dialog?.close(), stats:()=>`<div role="status">${esc(message)}</div>`+statistics(games, column, ascending, page, least) };
}
