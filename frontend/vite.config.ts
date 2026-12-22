import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // The app says when a new version is ready and reloads only when asked (UpdateNotice)
        registerType: 'prompt',
        injectRegister: false,
        manifest: {
          name: 'CloudReader',
          short_name: 'CloudReader',
          description: 'Read, highlight and ask questions about your PDFs. They stay in your own Google Drive.',
          id: '/',
          start_url: '/',
          display: 'standalone',
          background_color: '#f7f4ee',
          theme_color: '#f7f4ee',
          categories: ['books', 'education', 'productivity'],
          icons: [
            {src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png'},
            {src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png'},
            {src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable'},
          ],
        },
        workbox: {
          // Everything needed to open the library and read; p5 only draws AI animations
          globPatterns: ['**/*.{js,mjs,css,html,webp}'],
          globIgnores: ['**/p5*', '**/P5Renderer*', '**/AnimationPlayer*', '**/pdfjs-*/**'],
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/api\//],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              // Fonts, character maps and decoders that some PDFs need
              urlPattern: ({url, sameOrigin}) => sameOrigin && url.pathname.startsWith('/pdfjs-'),
              handler: 'CacheFirst',
              options: {cacheName: 'pdfjs', expiration: {maxEntries: 60}},
            },
            {
              urlPattern: ({url}) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
              handler: 'StaleWhileRevalidate',
              options: {cacheName: 'fonts', expiration: {maxEntries: 30}},
            },
          ],
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          // Libraries change less often than app code: a separate chunk stays cached across deploys
          manualChunks(id: string) {
            if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react';
            if (/node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/.test(id)) return 'motion';
          },
        },
      },
    },
    optimizeDeps: {
      exclude: ['pdfjs-dist'],
      include: ['p5'],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      proxy: {
        '/api': {
          target: process.env.VITE_BACKEND_PROXY_URL || process.env.BACKEND_URL || 'http://localhost:8000',
          changeOrigin: true,
          secure: false,
        },
      },
    },
  };
});
