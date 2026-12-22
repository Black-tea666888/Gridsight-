// Tiny static server with HTTP Range support (needed for Cloud-Optimized GeoTIFF reads).
import { createServer } from 'node:http';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const root = normalize(new URL('..', import.meta.url).pathname);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.tif': 'image/tiff', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.jpg': 'image/jpeg' };
const port = Number(process.argv[2] || 8765);

createServer((req, res) => {
  const path = normalize(join(root, decodeURIComponent(req.url.split('?')[0])));
  if (!path.startsWith(root)) { res.writeHead(403).end(); return; }
  const file = existsSync(path) && statSync(path).isDirectory() ? join(path, 'index.html') : path;
  if (!existsSync(file)) { res.writeHead(404).end(); return; }
  const buf = readFileSync(file);
  const headers = { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  if (m) {
    const start = Number(m[1]);
    const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': end - start + 1 });
    res.end(buf.subarray(start, end + 1));
  } else {
    res.writeHead(200, { ...headers, 'Content-Length': buf.length });
    res.end(buf);
  }
}).listen(port, () => console.log(`serving ${root} on ${port}`));
