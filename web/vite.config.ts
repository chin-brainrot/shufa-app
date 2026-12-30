import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

const base = '/shufa-app/';

export default defineConfig({
  base,
  plugins: [
    preact(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: [
        'favicon.svg',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/apple-touch-icon.png',
        'icons/icon-192.svg',
        'icons/icon-512.svg',
      ],
      manifest: {
        name: '西英書法助手',
        short_name: '西英書法助手',
        description: '歷代名家書法字帖檢索與閱讀工具，支援繁簡異體字通查',
        lang: 'zh-Hant',
        theme_color: '#f6f1e7',
        background_color: '#f6f1e7',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Keep precache light (only app shell), cache data/images at runtime (same-origin or external CDN/R2)
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,svg,ico}'],
        globIgnores: ['data/**'],
        runtimeCaching: [
          {
            urlPattern: /\/meta\.json(\?.*)?$/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'shufa-data-meta',
              networkTimeoutSeconds: 3,
              cacheableResponse: { statuses: [0, 200] },
              expiration: {
                maxEntries: 4,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
          {
            urlPattern: /\/(authors|works|variants|sources)\.json(\?.*)?$|\/(chars|works)\/.*\.json(\?.*)?$/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'shufa-data-json',
              cacheableResponse: { statuses: [0, 200] },
              expiration: {
                maxEntries: 4000,
                maxAgeSeconds: 60 * 60 * 24 * 60,
              },
            },
          },
          {
            urlPattern: /\/(glyphs|works)\/.*\.webp(\?.*)?$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'shufa-images',
              cacheableResponse: { statuses: [0, 200] },
              expiration: {
                maxEntries: 30000,
                maxAgeSeconds: 60 * 60 * 24 * 180,
              },
            },
          },
        ],
      },
    }),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    copyPublicDir: process.env.VITE_SKIP_PUBLIC_COPY !== '1',
  },
});
