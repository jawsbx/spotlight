import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'Spotlight — Interactive Spotify Now Playing',
        short_name: 'Spotlight',
        description:
          'Interactive, low-latency Spotify now-playing stage with synced karaoke lyrics, dynamic album palettes, audio-reactive EQ borders, and Chromecast support.',
        theme_color: '#0b0a0a',
        background_color: '#0b0a0a',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        icons: [
          {
            src: '/icons/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'],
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
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        receiver: resolve(import.meta.dirname, 'receiver.html'),
      },
    },
  },
});
