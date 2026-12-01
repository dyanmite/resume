import react from '@vitejs/plugin-react';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { BadRequest, handleRole, handleSync } from './server/handler.js';
import { MemoryStore } from './server/store.js';

/** Serves /api/* from the same handlers Vercel uses, with an in-memory store. */
function devApi(): Plugin {
  const store = new MemoryStore();
  const read = (req: IncomingMessage) =>
    new Promise<unknown>((resolve, reject) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        try {
          resolve(data ? JSON.parse(data) : {});
        } catch (e) {
          reject(e);
        }
      });
    });
  const send = (res: ServerResponse, code: number, body: unknown) => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  };
  const mount = (server: { middlewares: { use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void } }) => {
    server.middlewares.use(async (req, res, next) => {
      const route = req.url?.split('?')[0];
      if (route !== '/api/sync' && route !== '/api/role') return next();
      try {
        const body = (await read(req)) as never;
        send(res, 200, route === '/api/sync' ? await handleSync(store, body) : await handleRole(store, body));
      } catch (e) {
        send(res, e instanceof BadRequest || e instanceof SyntaxError ? 400 : 500, { error: (e as Error).message });
      }
    });
  };
  return { name: 'resume-dev-api', configureServer: mount, configurePreviewServer: mount };
}

export default defineConfig({
  plugins: [
    react(),
    devApi(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Resume — websites that resume themselves',
        short_name: 'Resume',
        theme_color: '#191917',
        background_color: '#F6F5F1',
        display: 'standalone',
        icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' }],
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
      },
    }),
  ],
});
