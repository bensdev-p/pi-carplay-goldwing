#!/usr/bin/env node
/**
 * Zero-dependency server for the Pi:
 *   - serves the built app from dist/
 *   - serves config/keymap.json and assets/
 *   - GET/PUT /api/config  ⇄  config/config.json (the persisted settings)
 * Usage: node server/serve.mjs [--port 8080]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const CONFIG_FILE = path.join(ROOT, 'config', 'config.json');
const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > 0 ? process.argv[portArg + 1] : process.env.PORT || 8080);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function send(res, status, body, type = 'text/plain') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

function serveFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'not found');
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}

/** Resolve a URL path inside `base`, refusing anything that escapes it. */
function safeJoin(base, urlPath) {
  const p = path.normalize(path.join(base, decodeURIComponent(urlPath)));
  return p.startsWith(base + path.sep) || p === base ? p : null;
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/config') {
      if (req.method === 'GET') {
        return send(res, 200, fs.existsSync(CONFIG_FILE) ? fs.readFileSync(CONFIG_FILE) : '', 'application/json');
      }
      if (req.method === 'PUT') {
        let body = '';
        req.on('data', (c) => {
          body += c;
          if (body.length > 1e6) req.destroy();
        });
        req.on('end', () => {
          try {
            JSON.parse(body);
            const tmp = CONFIG_FILE + '.tmp';
            fs.writeFileSync(tmp, body);
            fs.renameSync(tmp, CONFIG_FILE); // atomic: no half-written config on power loss
            send(res, 204, '');
          } catch {
            send(res, 400, 'bad json');
          }
        });
        return;
      }
      return send(res, 405, 'method not allowed');
    }
    if (url.pathname.startsWith('/config/')) {
      const f = safeJoin(path.join(ROOT, 'config'), url.pathname.slice('/config/'.length));
      return f && f.endsWith('.json') ? serveFile(res, f) : send(res, 404, 'not found');
    }
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const f = safeJoin(DIST, rel);
    if (!f) return send(res, 403, 'forbidden');
    serveFile(res, f);
  })
  .listen(PORT, '127.0.0.1', () => console.log(`idle display on http://127.0.0.1:${PORT}/?kiosk`));
