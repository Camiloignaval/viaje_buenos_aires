import { defineConfig } from "@playwright/test";

// Harness de screenshots de la experiencia de ACCESO, atado a la galería de
// estados dev-only (/dev/states?state=…). No depende de API/Mongo/login real.
// Levanta Vite en un puerto fijo para ser reproducible.
const PORT = 4188;
const HOST = "127.0.0.1";

// Opcional: usar un Chromium ya instalado cuando la versión descargada por
// `npx playwright install` no coincide con la de @playwright/test (p. ej.
// PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=…/chrome-headless-shell.exe). Solo
// afecta a los proyectos Chromium.
const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const chromiumLaunch = chromiumExecutable ? { launchOptions: { executablePath: chromiumExecutable } } : {};

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  workers: 2,
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: {
    baseURL: `http://${HOST}:${PORT}`,
  },
  // Viewports Chromium + una pasada desktop en Firefox y móvil en WebKit para
  // detectar diferencias de popup, scrollbar y safe-area entre motores.
  projects: [
    { name: "mobile-small", use: { ...chromiumLaunch, viewport: { width: 360, height: 740 }, deviceScaleFactor: 2 } },
    { name: "mobile-medium", use: { ...chromiumLaunch, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 } },
    { name: "mobile-414", use: { ...chromiumLaunch, viewport: { width: 414, height: 896 }, deviceScaleFactor: 2 } },
    { name: "mobile-large", use: { ...chromiumLaunch, viewport: { width: 430, height: 932 }, deviceScaleFactor: 2 } },
    { name: "tablet", use: { ...chromiumLaunch, viewport: { width: 820, height: 1180 } } },
    { name: "desktop", use: { ...chromiumLaunch, viewport: { width: 1440, height: 900 } } },
    { name: "firefox-desktop", use: { browserName: "firefox", viewport: { width: 1440, height: 900 } } },
    {
      name: "webkit-iphone",
      use: { browserName: "webkit", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 },
    },
  ],
});
