import { defineConfig, Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

const CONFIG_FILE = path.resolve(__dirname, 'config/config.json');

/** Dev-only: GET/PUT /api/config persists to config/config.json (same API as server/serve.mjs). */
function configApi(): Plugin {
  return {
    name: 'idle-config-api',
    configureServer(server) {
      server.middlewares.use('/api/config', (req, res) => {
        if (req.method === 'GET') {
          res.setHeader('content-type', 'application/json');
          res.end(fs.existsSync(CONFIG_FILE) ? fs.readFileSync(CONFIG_FILE) : '');
          return;
        }
        if (req.method === 'PUT') {
          let body = '';
          req.on('data', (c) => (body += c));
          req.on('end', () => {
            try {
              JSON.parse(body);
              fs.writeFileSync(CONFIG_FILE, body);
              res.statusCode = 204;
            } catch {
              res.statusCode = 400;
            }
            res.end();
          });
          return;
        }
        res.statusCode = 405;
        res.end();
      });
    },
  };
}

/** Build: copy /assets (sprites etc.) into dist/assets so the Pi server can serve them. */
function copyAssets(): Plugin {
  return {
    name: 'idle-copy-assets',
    apply: 'build',
    closeBundle() {
      fs.cpSync(path.resolve(__dirname, 'assets'), path.resolve(__dirname, 'dist/assets'), { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [configApi(), copyAssets()],
  publicDir: false,
  base: './',
  server: { host: true, port: 5173 },
  build: {
    target: 'chrome110',
    assetsInlineLimit: 0,
    assetsDir: 'bundle', // keep /assets for sprites
  },
});
