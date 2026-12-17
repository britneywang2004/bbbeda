// HTTPS static server for the built game. Phones refuse camera access over plain http, so this serves dist/ with a
// local self-signed certificate (see certs/). Safari/Chrome will warn the first time; accept it to grant camera.
//   node tools/https-server.mjs [port]
import { createServer } from 'node:https';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const certDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'certs');
const port = Number(process.argv[2]) || 8443;
const key = await readFile(join(certDir, 'key.pem'));
const cert = await readFile(join(certDir, 'cert.pem'));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.wasm': 'application/wasm', '.task': 'application/octet-stream',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

createServer({ key, cert }, (req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = join(root, normalize(url === '/' ? '/index.html' : url));
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
  res.writeHead(200, {
    'Content-Type': MIME[extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  createReadStream(file).pipe(res);
}).listen(port, '0.0.0.0', () => console.log(`https ready on https://localhost:${port}/`));
