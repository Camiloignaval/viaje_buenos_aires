import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { registerSW } from "virtual:pwa-register";
import { polyfillCountryFlagEmojis } from "country-flag-emoji-polyfill";
import { z } from "zod";
import { installGlobalErrorReporting } from "@/components/feedback/errorReporter";
import { AlaiaOpening } from "@/features/opening/components/AlaiaOpening";
import { AppProviders } from "@/providers/AppProviders";
import { runBrandMigration } from "@/lib/brandMigration";
import { router } from "./router";
// Tipografía editorial autoalojada (sin CDN, funciona offline). Va en cada stack
// DESPUÉS de la fuente de Apple que reemplaza: en iOS/macOS nada cambia; en
// Android/Windows deja de caer a una serif genérica. El navegador solo descarga
// un archivo si llega a usarlo, y por unicode-range solo el subset latino.
import "@fontsource-variable/source-serif-4/wght.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "@fontsource-variable/bodoni-moda/wght.css";
import "@fontsource-variable/bodoni-moda/wght-italic.css";
import "@fontsource/cinzel/400.css";
import "@fontsource/cinzel/600.css";
import "@fontsource-variable/dancing-script/wght.css";
import "@/styles/shell.css";

// Monitoreo de errores propio (POST /api/client-errors), solo en producción y
// lo antes posible para cubrir también los errores del arranque.
if (import.meta.env.PROD) {
  installGlobalErrorReporting();
}

// CSP estricta (vercel.json, sin 'unsafe-eval'): zod sondea `new Function`
// para su modo JIT y, aunque lo atrapa, el navegador reporta una violación
// (y la reportaríamos como error). jitless evita el sondeo; la validación
// es la misma.
z.config({ jitless: true });

// Banderas consistentes en Chromium/Windows; el font queda local, sin CDN en runtime.
polyfillCountryFlagEmojis("Twemoji Country Flags", "/fonts/TwemojiCountryFlags.woff2");

// Migración de marca Alaia → Alaia de las claves locales, ANTES del primer render
// que las lee. Idempotente y sin pérdida (copy-if-absent, no borra las viejas).
runBrandMigration();

// PWA de Alaia: registra el Service Worker (instalable + offline, autoUpdate).
registerSW({ immediate: true });

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("No se encontró el elemento raíz #root");

createRoot(rootEl).render(
  <StrictMode>
    <AppProviders>
      <AlaiaOpening>
        <RouterProvider router={router} />
      </AlaiaOpening>
    </AppProviders>
  </StrictMode>,
);
