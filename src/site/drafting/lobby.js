import { SIDE_RGB } from "../../shared/sides.js";

// Look for horizontal chords of solid dots between white margins. Check the
// vertical diameter too, then take the longest aligned column in the image.
export function lobbyRows({ width, height, data }) {
  const pixel = (x,y) => (y * width + x) * 4;
  const white = i => data[i] > 220 && data[i+1] > 220 && data[i+2] > 220;
  const matches = (i, [r,g,b]) => Math.abs(data[i]-r) < 32 && Math.abs(data[i+1]-g) < 32 && Math.abs(data[i+2]-b) < 32;
  const dots = [];
  for (let y = 0; y < height; y += 3) {
    for (let x = 0; x < width-12; x++) {
      if (white(pixel(x,y)) || (x > 2 && !white(pixel(x-3,y)))) continue;
      const side = SIDE_RGB.findIndex(c => matches(pixel(x,y),c));
      if (side < 0) continue;
      const same = (u,v) => matches(pixel(u,v),SIDE_RGB[side]);
      const start = x;
      while (x < width && same(x,y)) x++;
      const w = x-start, cx = Math.floor((x+start)/2);
      if (w < 10 || x+4 >= width || !white(pixel(x+3,y))) continue;
      let top = y, bottom = y;
      while (top > 0 && same(cx,top-1)) top--;
      while (bottom+1 < height && same(cx,bottom+1)) bottom++;
      const d = bottom-top+1, cy = (top+bottom)/2;
      if (Math.abs(w-d) > d*.13 || Math.abs(cy-y) > d*.16 || dots.some(p => Math.abs(p.x-cx)<d/3 && Math.abs(p.y-cy)<d/3)) continue;
      if (same(Math.round(cx+w*.42),Math.round(cy+d*.42))) continue;
      dots.push({ x:cx, y:cy, d, side });
    }
  }
  let rows = [];
  for (const dot of dots) {
    const column = dots.filter(p => Math.abs(p.x-dot.x) < dot.d*.15 && Math.abs(p.d-dot.d) < dot.d*.16);
    if (column.length > rows.length) rows = column;
  }
  // A one-pixel diameter error matters at 1080p. Average across the column.
  const diameter = rows.reduce((n,p) => n+p.d,0)/rows.length;
  for (const row of rows) row.d = diameter;
  return rows.filter((p,i) => rows.findIndex(other => other.side === p.side) === i);
}

function canvas(width,height) {
  const el = document.createElement("canvas");
  el.width = width;
  el.height = height;
  return el.getContext("2d",{willReadFrequently:true});
}

// The lobby uses outlined narrow lettering. Render the alphabet once at a
// fixed baseline so O/0/o and letters with descenders stay distinguishable.
const height = 84;
// Pack the 80 comparison pixels in each column into five words. Counting
// differing bits avoids an inner loop over every pixel for every candidate.
const bits = new Uint8Array(65536);
for (let i = 1; i < bits.length; i++) bits[i] = bits[i >> 1] + (i & 1);
function pack(width, sample) {
  const words = new Uint16Array(width*5);
  for (let x=0; x<width; x++) {
    for (let y=0; y<80; y++) words[x*5+(y>>4)] |= sample(x,y+2) << (y&15);
  }
  return words;
}

function alphabet() {
  const ctx = canvas(110,height);
  ctx.font = '84px "Arial Narrow", Arial, sans-serif';
  ctx.scale(38.5 / ctx.measureText("e").width,1);
  ctx.lineWidth = 3.2;
  ctx.lineJoin = "round";
  return [..."abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_-."].map(char => {
    ctx.clearRect(0,0,160,height);
    ctx.strokeText(char,10,64);
    ctx.fillText(char,10,64);
    const {data} = ctx.getImageData(0,0,110,height);
    const columns = Array.from({length:110},(_,x) => Uint8Array.from({length:height},(_,y) => Number(data[(y*110+x)*4+3]>127)));
    const ink = col => col.includes(1);
    const left = columns.findIndex(ink);
    const advance = ctx.measureText(char).width * ctx.getTransform().a;
    const width = columns.findLastIndex(ink)+1-left;
    return {char, advance, left: left - 10 * ctx.getTransform().a, width, words:pack(width,(x,y)=>columns[x+left][y])};
  });
}

function readName(source, {x,y,d}, letters) {
  const line = canvas(1600,height);
  line.drawImage(source,x+d*.72,y-d*.49,1600*d/68,height*d/68,0,0,1600,height);
  const {data} = line.getImageData(0,0,1600,height);
  const mask = new Uint8Array(1600*height);
  for (let i = 0; i < mask.length; i++) {
    const j = i*4;
    mask[i] = data[j+3]>128 && data[j]<128 && data[j+1]<128 && data[j+2]<128;
  }
  const ink = (u,v) => mask[v*1600+u];
  const counts = new Uint32Array(1601);
  let width = 0;
  for (let u = 0; u < 1600 && u-width < 18; u++) {
    counts[u+1] = counts[u];
    for (let v = 0; v < height; v++) if (ink(u,v)) counts[u+1]++;
    if (counts[u+1] > counts[u]) width = u+1;
  }
  // Find the least-error sequence, allowing adjacent letters to touch.
  if (!width) return "";
  const samples = [-2,-1,0,1,2].map(shift => pack(width+2,(u,v) => ink(u,v+shift)));
  const paths = [{ cost:0, name:"" }];
  const score = new Map();
  for (let start = 0; start < width; start++) {
    const path = paths[start];
    if (!path || path.name.length >= 24 || path.cost > counts[start]*.65+300) continue;
    let first = start;
    while (first < width && counts[first+1]-counts[first] < 3) first++;
    for (const letter of letters) {
      const {words} = letter;
      for (let pos = Math.max(0,first-2); pos <= Math.min(first+2,width-letter.width+2); pos++) {
        const end = Math.min(pos+letter.width,width);
        const key = pos*100+letter.char.charCodeAt(0);
        let error = score.get(key);
        if (error === undefined) {
          error = Infinity;
          for (const sample of samples) {
            let diff = 0;
            for (let i=0; i<words.length; i++) diff += bits[words[i] ^ sample[pos*5+i]];
            error = Math.min(error,diff);
          }
          score.set(key,error);
        }
        const gap = path.name ? Math.abs(pos-letter.left-path.next) : 0;
        // The narrow font renders capital I almost identically to lowercase l.
        const cost = path.cost + error + Math.abs(counts[pos]-counts[start]) + gap*22 + 40 + (letter.char === "I" ? 60 : letter.char === "." ? 125 : 0);
        if (!paths[end] || paths[end].cost > cost)
          paths[end] = {cost,name:path.name+letter.char,next:pos-letter.left+letter.advance};
      }
    }
  }
  const best = paths[width];
  return best && best.cost < counts[width]*.65 ? best.name : "";
}

export async function readLobby(file) {
  const bitmap = await createImageBitmap(file);
  const ctx = canvas(bitmap.width,bitmap.height);
  ctx.drawImage(bitmap,0,0);
  bitmap.close();
  const rows = lobbyRows(ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height));
  const letters = alphabet();
  return rows.map(row => [row.side,readName(ctx.canvas,row,letters)]).filter(([,name]) => name);
}
