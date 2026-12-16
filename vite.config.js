import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const THEME = '#080808'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // 'prompt': a new version waits; components/UpdateToast.jsx applies it quietly (launch, route change, tab switch) but
      // never while a form is in progress (lib/updateGuard.js), so an update never wipes a half-filled flyer form.
      registerType: 'prompt',
      includeAssets: ['favicon-32.png', 'apple-touch-icon.png', 'logo-wordmark.png'],
      manifest: {
        name: 'High Energy Events',
        short_name: 'High Energy',
        description: 'Detroit African & Caribbean events: afrobeats, dancehall, soca and reggae, every flyer in date order. Upload a flyer and post in seconds.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: THEME,
        theme_color: THEME,
        categories: ['entertainment', 'music', 'lifestyle'],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Create event', short_name: 'Create', url: '/create', icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'My tickets', short_name: 'Tickets', url: '/tickets', icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] },
        ],
      },
      workbox: {
        // follow-alert pushes: the push / notificationclick handlers (public/push-sw.js)
        importScripts: ['/push-sw.js'],
        // App shell only. Fonts: precache the latin subset (the other unicode-range subsets load online if ever needed).
        globPatterns: ['**/*.{js,css,html,png,svg}', '**/*latin-wght-normal*.woff2'],
        globIgnores: ['**/icon-maskable-512.png', '**/og-default.png'],
        navigateFallback: '/index.html',
        // Share links (/e/<id>) are plain navigations the app redirects client-side; never let the worker
        // treat the Vercel middleware / preview assets as app shell.
        // Legal pages are standalone static HTML: let the browser fetch them from the network instead of the app shell.
        // /_vercel/insights/* (Vercel Web Analytics) is never app shell.
        // Old-site addresses go to the network so the server can redirect them (src/lib/seoHtml.js legacyRoute).
        navigateFallbackDenylist: [/^\/api\//, /^\/_vercel\//, /^\/events\/[^/]+\/?(\?|$)/, /^\/(about|help|rentals|users)(\/|\?|$)/, /^\/sitemap/, /^\/og-default\.png$/, /^\/(privacy|privacy-policy|terms|terms-of-service)\/?(\?|$)/],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Events list: network first so it is always fresh, last good copy when offline.
            urlPattern: ({ url, request }) => request.method === 'GET' && url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/rest/v1/events'),
            handler: 'NetworkFirst',
            options: { cacheName: 'events-api', networkTimeoutSeconds: 4, expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 3 }, cacheableResponse: { statuses: [200] } },
          },
          {
            // Flyers are immutable once uploaded (random file names): cache them as you browse (Supabase uploads, and legacy
            // flyers served by our same-origin /api/flyer proxy).
            urlPattern: ({ url }) => (url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/storage/v1/object/public/flyers/')) || (url.origin === self.location.origin && url.pathname === '/api/flyer'),
            handler: 'CacheFirst',
            options: { cacheName: 'flyers', expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
    }),
  ],
  server: { port: 5173 },
})
