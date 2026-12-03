import { resolve } from "node:path";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import react from "@vitejs/plugin-react";

// Normalizado a "/" — en Windows resolve() devuelve backslashes y la resolución
// de imports de Vite espera separadores POSIX.
const srcDir = resolve(__dirname, "src").replace(/\\/g, "/");

// Alaia es una SPA React única (index.html). `admin.html` es Alaia Studio, una
// herramienta aparte que NO es la app instalable: este plugin le quita el
// <link rel="manifest"> que vite-plugin-pwa inyecta en cada HTML del build, para
// que solo index.html se anuncie/instale como Alaia.
function stripManifestFromStudio() {
  return {
    name: "strip-manifest-from-studio",
    enforce: "post",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (ctx.filename?.endsWith("admin.html")) {
          return html.replace(/<link rel="manifest"[^>]*>\n?/, "");
        }
        return html;
      },
    },
  };
}

// En dev, `npm run dev` solo sirve el frontend. Las funciones serverless en
// `api/` necesitan `vercel dev`. Sin esto, Vite devolvería el código fuente de
// esos archivos como texto para /api/*, y con el fallback SPA cualquier /api/*
// sin match caería en index.html (HTML donde el cliente espera JSON).
function blockApiRoutes(req, res, next) {
  if (req.url?.startsWith("/api/")) {
    res.statusCode = 404;
    res.end();
    return;
  }
  next();
}

export default defineConfig({
  // Alias @/* → src/*, espejo de tsconfig paths. Forma regex con $1: la forma
  // string bare "@" no matchea de forma fiable en Vite 8/Rolldown.
  resolve: {
    alias: [{ find: /^@\/(.*)$/, replacement: `${srcDir}/$1` }],
  },
  build: {
    rollupOptions: {
      input: {
        // Alaia: la SPA React única.
        // Vite 8/Rolldown rechaza nombres de assets absolutos en un build
        // multi-entry. Estos paths son relativos al `root` de Vite (app/).
        main: "index.html",
        // Alaia Studio (herramienta de validación/exportación, entrada aparte).
        admin: "admin.html",
      },
    },
  },
  plugins: [
    react({ include: /\.(jsx|tsx)$/ }),
    {
      name: "block-api-in-dev",
      configureServer(server) {
        server.middlewares.use(blockApiRoutes);
      },
      configurePreviewServer(server) {
        server.middlewares.use(blockApiRoutes);
      },
    },
    // PWA de Alaia. El Service Worker se registra desde la SPA React
    // (src/app/main.tsx, virtual:pwa-register) — nunca desde Studio.
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: null, // registro manual desde React (main.tsx)
      injectManifest: {
        // El precache es el shell instalable, NO la biblioteca editorial. Las
        // imágenes de historias se guardan bajo demanda desde sw.ts.
        // Las fuentes editoriales (solo subset latino) son parte del shell: sin
        // ellas, offline la historia caería a una serif genérica.
        globPatterns: ["**/*.{js,css,html,svg,webmanifest,ico}", "assets/*-latin-*.woff2"],
        globIgnores: [
          "assets/*-latin-ext-*.woff2",
          // Studio no es la app instalable.
          "admin.html",
          // Export bruto de íconos: duplica assets ya curados bajo /icons.
          "AppAssets_2026-07-09/**/*",
        ],
        // El fallback de navegación (SPA → /index.html) se define dentro del
        // propio Service Worker (src/sw.ts): en modo injectManifest Workbox no
        // acepta navigateFallback en la config.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
      includeAssets: [
        "icons/Web/favicon.ico",
        "icons/Web/favicon-16x16.png",
        "icons/Web/favicon-32x32.png",
        "icons/Web/apple-touch-icon.png",
        "icons/Web/android-chrome-192x192.png",
        "icons/Web/android-chrome-512x512.png",
        "icons/Web/icon-maskable-192x192.png",
        "icons/Web/icon-maskable-512x512.png",
        "icons/Web/og.png",
        "logo_original.png",
      ],
      manifest: {
        id: "/",
        name: "Alaia — Historias de viaje",
        short_name: "Alaia",
        description: "Un compañero para vivir y recordar cada viaje.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#0f0e0d",
        theme_color: "#0f0e0d",
        lang: "es",
        icons: [
          { src: "/icons/Web/android-chrome-192x192.png", sizes: "192x192", type: "image/png", purpose: "maskable any" },
          { src: "/icons/Web/android-chrome-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable any" },
          { src: "/icons/Web/icon-maskable-192x192.png", sizes: "192x192", type: "image/png", purpose: "maskable any" },
          { src: "/icons/Web/icon-maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable any" },
        ],
      },
    }),
    stripManifestFromStudio(),
  ],
});
