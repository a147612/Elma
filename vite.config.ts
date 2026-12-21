import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

/**
 * version.json next to index.html: the version a waiting update brings, so
 * 設定 can say 「新版本 v… 準備好了」. Not precached (json is not in the glob),
 * and fetched with no-store.
 */
function versionFile(): Plugin {
  return {
    name: 'elma-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: pkg.version }) + '\n' });
    },
  };
}

// Relative base so the same build works at https://<user>.github.io/Elma/
// or any other sub-path. Routing uses the URL hash.
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { target: 'es2022', chunkSizeWarningLimit: 1600 },
  // The Verovio engine runs in a module worker (iOS 15+).
  worker: { format: 'es' },
  plugins: [
    react(),
    versionFile(),
    VitePWA({
      // A new version waits until エルマ sends SKIP_WAITING at a quiet moment
      // (lib/appUpdate registers the worker and decides when).
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'エルマ',
        short_name: 'エルマ',
        description: '沿著譜，慢慢走一段路。個人琴譜本。',
        lang: 'zh-Hant',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: '#F4EFE5',
        theme_color: '#F4EFE5',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Piano samples and the Verovio engine (~7 MB) are precached so a
        // playable score also works offline.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,webmanifest}', 'samples/piano/*.mp3'],
        globIgnores: ['pdfjs/**'],
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        navigateFallback: 'index.html',
        // A real page (Google's consent screen links to it), not an app route.
        navigateFallbackDenylist: [/privacy\.html$/],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.includes('/pdfjs/'),
            handler: 'CacheFirst',
            options: { cacheName: 'pdfjs-assets', expiration: { maxEntries: 400 } },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com',
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'google-fonts-css' },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.gstatic.com',
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
});
