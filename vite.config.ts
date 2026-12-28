import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig, type Connect, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function resolveCustomHttps() {
  const keyPath = process.env.HTTPS_KEY_PATH || resolve(import.meta.dirname, '.certs/key.pem');
  const certPath = process.env.HTTPS_CERT_PATH || resolve(import.meta.dirname, '.certs/cert.pem');
  if (existsSync(keyPath) && existsSync(certPath)) {
    return {
      key: readFileSync(keyPath),
      cert: readFileSync(certPath),
    };
  }
  return undefined;
}

function detectLocalWifiIpv4(): string {
  const nets = networkInterfaces();
  const candidates: string[] = [];
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal) {
        candidates.push(net.address);
      }
    }
  }
  // Prefer typical home Wi-Fi LAN subnets (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
  const preferred = candidates.find(
    (ip) => ip.startsWith('192.168.') || ip.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(ip),
  );
  return preferred ?? candidates[0] ?? '127.0.0.1';
}

/**
 * Built-in Zero-Config Same-Wi-Fi LAN Cast Sync Relay (works in `vite dev` & `vite preview`).
 * Allows any TV, tablet, phone, or second computer on the same Wi-Fi to open
 * `/receiver.html` (or scan the QR code) and stay synced in real time via Server-Sent Events.
 */
function spotlightLanCastPlugin(): Plugin {
  const clients = new Set<ServerResponse>();
  let latestPayload: string | null = null;

  const attachMiddlewares = (middlewares: Connect.Server, port: number) => {
    middlewares.use('/api/lan-info', (req: IncomingMessage, res: ServerResponse) => {
      if (req.method !== 'GET') {
        res.statusCode = 405;
        res.end();
        return;
      }
      const lanIp = detectLocalWifiIpv4();
      const protocol = process.env.DISABLE_HTTPS === '1' ? 'http' : 'https';
      const receiverUrl = `${protocol}://${lanIp}:${port}/receiver.html`;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(
        JSON.stringify({
          lanIp,
          port,
          protocol,
          receiverUrl,
          connectedScreens: clients.size,
        }),
      );
    });

    middlewares.use('/api/lan-sync/stream', (req: IncomingMessage, res: ServerResponse) => {
      if (req.method !== 'GET') {
        res.statusCode = 405;
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(': connected\n\n');
      clients.add(res);

      if (latestPayload) {
        res.write(`data: ${latestPayload}\n\n`);
      }

      const keepAlive = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
      }, 20_000);

      req.on('close', () => {
        clearInterval(keepAlive);
        clients.delete(res);
      });
    });

    middlewares.use('/api/lan-sync', (req: IncomingMessage, res: ServerResponse) => {
      if (req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json');
        res.end(latestPayload ?? 'null');
        return;
      }
      if (req.method !== 'POST') {
        res.statusCode = 405;
        res.end();
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      req.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes <= 512_000) chunks.push(chunk);
      });
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (body) {
          latestPayload = body;
          const frame = `data: ${body}\n\n`;
          for (const client of clients) {
            if (!client.writableEnded) {
              client.write(frame);
            }
          }
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, connectedScreens: clients.size }));
      });
    });
  };

  return {
    name: 'spotlight-lan-cast-relay',
    configureServer(server) {
      const port = server.config.server.port ?? 5173;
      attachMiddlewares(server.middlewares, port);
    },
    configurePreviewServer(server) {
      const port = server.config.preview.port ?? 4173;
      attachMiddlewares(server.middlewares, port);
    },
  };
}

const disableHttps = process.env.DISABLE_HTTPS === '1';
const customHttps = disableHttps ? undefined : resolveCustomHttps();

export default defineConfig({
  plugins: [
    react(),
    spotlightLanCastPlugin(),
    ...(disableHttps || customHttps
      ? []
      : [
          basicSsl({
            name: 'spotlight-local',
            domains: ['localhost', '127.0.0.1', detectLocalWifiIpv4()],
          }),
        ]),
    VitePWA({
      registerType: 'autoUpdate',
      devOptions: {
        enabled: true,
        type: 'classic',
        navigateFallback: 'index.html',
      },
      includeAssets: [
        'icons/icon.svg',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png',
        'icons/apple-touch-icon.png',
        'screenshots/desktop.png',
        'screenshots/mobile.png',
      ],
      manifest: {
        id: '/',
        name: 'Spotlight — Interactive Spotify Now Playing',
        short_name: 'Spotlight',
        description:
          'Interactive, low-latency Spotify now-playing room with synced karaoke lyrics, dynamic album palettes, Halation perimeter light, and Wi-Fi / Chromecast casting.',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        categories: ['music', 'entertainment'],
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        screenshots: [
          {
            src: '/screenshots/desktop.png',
            sizes: '1280x800',
            type: 'image/png',
            form_factor: 'wide',
            label: 'Spotlight desktop kinetic lyrics room',
          },
          {
            src: '/screenshots/mobile.png',
            sizes: '720x1280',
            type: 'image/png',
            form_factor: 'narrow',
            label: 'Spotlight mobile now-playing room',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'],
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/lrclib\.net\/api\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'spotlight-lyrics-cache',
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 60 * 60 * 24 * 14,
              },
            },
          },
          {
            urlPattern: /^https:\/\/i\.scdn\.co\/image\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'spotlight-artwork-cache',
              expiration: {
                maxEntries: 120,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
            },
          },
        ],
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
    ...(disableHttps ? {} : { https: customHttps ?? {} }),
  },
  preview: {
    host: true,
    port: 4173,
    ...(disableHttps ? {} : { https: customHttps ?? {} }),
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        receiver: resolve(import.meta.dirname, 'receiver.html'),
      },
    },
  },
});
