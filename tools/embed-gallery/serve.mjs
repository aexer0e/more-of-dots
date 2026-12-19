// Local design review only. Serve the generated gallery and keep comments outside the web root.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.env.GALLERY_PORT || 4267);
const host = '127.0.0.1';
const file = path.resolve(root, process.env.GALLERY_REVIEW_FILE || 'runtime/embed-gallery/review.json');

function readReviews() {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
}
function valid(row) {
  return (
    row &&
    typeof row.key === 'string' &&
    row.key.length > 0 &&
    row.key.length <= 120 &&
    (row.pick === null || row.pick === 'current' || (typeof row.pick === 'string' && /^[A-O]$/.test(row.pick))) &&
    ['style', 'model', 'example', 'comment'].every(
      (k) => typeof row[k] === 'string' && row[k].length <= (k === 'comment' ? 4000 : 240),
    ) &&
    Number.isSafeInteger(row.updated)
  );
}
async function review(req, res, next) {
  if (req.url !== '/api/review') return next();
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const send = (status, body) => {
    res.statusCode = status;
    res.end(JSON.stringify(body));
  };
  if (req.headers.host !== host + ':' + port || (req.headers.origin && req.headers.origin !== 'http://' + host + ':' + port))
    return send(403, null);
  try {
    if (req.method === 'GET') return send(200, readReviews());
    if (req.method !== 'PUT') return send(405, null);
    if (!req.headers['content-type']?.startsWith('application/json')) return send(415, null);
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 30000) return send(413, null);
    }
    let row;
    try {
      row = JSON.parse(raw);
    } catch {
      return send(400, null);
    }
    if (!valid(row)) return send(400, null);
    // Merge a single link at a time. A delayed autosave cannot overwrite a newer edit.
    const rows = readReviews();
    const i = rows.findIndex((r) => r.key === row.key);
    if (i >= 0 && rows[i].updated > row.updated) return send(409, rows[i]);
    if (i < 0) rows.push(row);
    else rows[i] = row;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(rows, null, 2) + '\n', 'utf8');
    fs.renameSync(file + '.tmp', file);
    send(200, row);
  } catch (err) {
    console.error('Could not access local gallery feedback', err.message);
    send(500, null);
  }
}
const server = await preview({
  root,
  configFile: false,
  build: { outDir: 'build/embed-gallery' },
  preview: { host, port, strictPort: true, cors: false },
  plugins: [
    {
      name: 'gallery-review',
      configurePreviewServer(server) {
        server.middlewares.use(review);
      },
    },
  ],
});
server.printUrls();
