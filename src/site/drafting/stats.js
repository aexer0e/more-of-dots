import { DRAW } from "../../shared/draft-replay.js";

export function canRecord(draft, active) {
  const teams = new Set();
  for (const side of active) {
    const team = draft.sides[side];
    if (!draft.names[side]?.trim() || (team !== 0 && team !== 1)) return false;
    teams.add(team);
  }
  return teams.size === 2;
}

export function draftMode(players) {
  const sizes = [0, 0];
  for (const { team } of players) if (team === 0 || team === 1) sizes[team]++;
  return sizes.join("v");
}

// Players with fewer than `least` games are left out. Map statistics count every game.
export function standings(games, column = "rate", ascending = false, least = 0) {
  const people = new Map(), maps = new Map();
  for (const game of games) {
    if (game.winner === DRAW) continue;
    if (!maps.has(game.map)) maps.set(game.map, { label: game.label, games: 0, colours: new Map() });
    const map = maps.get(game.map);
    map.games++;
    for (const p of game.players) {
      const key = p.name.trim().toLowerCase();
      if (!people.has(key)) people.set(key, { name: p.name, games: 0, wins: 0, led: 0, wonAsCaptain: 0 });
      const player = people.get(key);
      if (!map.colours.has(p.side)) map.colours.set(p.side, { games: 0, wins: 0 });
      const colour = map.colours.get(p.side);
      const win = Number(p.team === game.winner);
      player.games++;
      if (game.winner == null) {
        player.unknown = (player.unknown ?? 0) + 1;
        continue;
      }
      player.wins += win;
      colour.games++;
      colour.wins += win;
      if (p.captain) {
        player.led++;
        player.wonAsCaptain += win;
      }
    }
  }
  const decided = p => p.games - (p.unknown ?? 0);
  const order = ascending ? 1 : -1;
  const compareName = (a,b) => a.name.localeCompare(b.name, "en", { sensitivity:"base" });
  const sorted = [...people.values()].filter(p => p.games >= least).sort((a,b) => {
    if (column === "name") return order * compareName(a,b);
    if (column === "rate") {
      // Compare unrounded fractions. Unrated players stay last in either direction.
      if (!decided(a) || !decided(b)) return Number(!decided(a)) - Number(!decided(b)) || compareName(a,b);
      return order * (a.wins * decided(b) - b.wins * decided(a)) || b.wins - a.wins || compareName(a,b);
    }
    return order * (a[column] - b[column]) || compareName(a,b);
  });
  return { people:sorted, maps };
}

// The starting borders are traced from this x-major ownership grid. Each
// 10 x 10 cell has the same area, including water. Never snap the result.
export function territoryCentres({width, height, grid}, sideCount) {
  const sums = Array.from({length:sideCount}, () => ({x:0, y:0, count:0}));
  for (let x=0; x<width; x++) {
    for (let y=0; y<height; y++) {
      const total = sums[grid[x*height+y]];
      if (!total) continue;
      total.x += x*10+5;
      total.y += y*10+5;
      total.count++;
    }
  }
  return sums.map(({x,y,count}) => count ? [x/count, y/count] : null);
}

// Use the whole label footprint, not just the centre pixel, to score coastlines.
// A fully submerged label costs as much as moving about two label heights.
function labelCost(tag, x, y, surface) {
  const distance = (x-tag.x)**2 + (y-tag.y)**2;
  if (!surface) return distance;
  const owner = surface(x,y);
  let water = 0;
  for (let dx=-5; dx<=5; dx++) for (let dy=-2; dy<=2; dy++) {
    if (surface(x+dx*tag.w/11, y+dy*tag.h/5) === -1) water++;
  }
  const penalty = owner === tag.side ? 0 : owner === -1 ? 25 : 16;
  return distance + tag.h**2 * (penalty + 4*water/55);
}

// Sample nearby dry ground once per resize. Also consider the exact centroid
// and contact with map and neighbour edges, including when land is scarce.
export function placeMapLabels(tags, width, height, surface) {
  const gap = surface && width < 390 ? 2 : 4;
  const intersects = (a,b) => a.left<b.right+gap && a.right>b.left-gap &&
    a.top<b.bottom+gap && a.bottom>b.top-gap;
  const candidates = new Map(tags.map(tag => [tag.side, []]));
  if (surface) {
    const sides = new Map(tags.map(tag => [tag.side, tag]));
    const step = width < 390 ? 2 : 3;
    for (let x=3; x<width; x+=step) for (let y=3; y<height; y+=step) {
      const tag = sides.get(surface(x,y));
      if (!tag || Math.hypot(x-tag.x,y-tag.y)>5*tag.h) continue;
      const left=x-tag.w/2, top=y-tag.h/2, right=left+tag.w, bottom=top+tag.h;
      if (left<3 || top<3 || right>width-3 || bottom>height-3) continue;
      candidates.get(tag.side).push({tag,left,top,right,bottom,cost:labelCost(tag,x,y,surface)});
    }
    for (const list of candidates.values()) list.sort((a,b) => a.cost-b.cost);
  }
  // Give small islands a chance to claim their limited dry space first.
  const constrained = [...tags].sort((a,b) => candidates.get(a.side).length - candidates.get(b.side).length);
  let best = null;
  for (const order of surface ? [constrained, tags] : [tags]) {
    for (let start = 0; start < tags.length; start++) {
      const placed = [];
      let distance = 0;
      for (let i = 0; i < tags.length; i++) {
        const tag = order[(start+i) % tags.length];
        const { x,y,w,h } = tag;
        const xs = [x-w/2, 3, width-w-3], ys = [y-h/2, 3, height-h-3];
        for (const box of placed) {
          xs.push(box.left-w-gap, box.right+gap);
          ys.push(box.top-h-gap, box.bottom+gap);
        }
        const overlaps = box => placed.some(b => intersects(box, b));
        let nearest = candidates.get(tag.side).find(box => !overlaps(box));
        for (const left of xs) for (const top of ys) {
          const right = left+w, bottom = top+h;
          if (left<3 || top<3 || right>width-3 || bottom>height-3) continue;
          if (nearest && (left+w/2-x)**2 + (top+h/2-y)**2 >= nearest.cost) continue;
          if (overlaps({left,top,right,bottom})) continue;
          const cost = labelCost(tag,left+w/2,top+h/2,surface);
          if (!nearest || cost < nearest.cost) nearest = { tag, left, top, right, bottom, cost };
        }
        if (!nearest) break;
        placed.push(nearest);
        distance += nearest.cost;
        if (best && distance >= best.distance) break;
      }
      if (placed.length === tags.length && (!best || distance < best.distance)) best = { placed, distance };
      if (best?.distance === 0) return placed;
    }
  }
  // Crowded islands sometimes require moving an earlier tag. Try the colour
  // with the fewest remaining options first, bounding work during resizes.
  if (surface && best?.placed.some(b => surface((b.left+b.right)/2,(b.top+b.bottom)/2) !== b.tag.side)) {
    let budget = 350;
    function fit(remaining, placed, distance) {
      if (!remaining.length) {
        best = { placed, distance };
        return;
      }
      remaining.sort((a,b) => a.length-b.length);
      for (const box of remaining[0]) {
        if (--budget<0 || distance+box.cost>=best.distance) break;
        const rest = remaining.slice(1).map(list => list.filter(b => !intersects(box,b)));
        if (rest.every(list => list.length)) fit(rest, [...placed,box], distance+box.cost);
      }
    }
    fit([...candidates.values()], [], 0);
  }
  return best?.placed ?? [];
}
