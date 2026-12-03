// Reporte de errores no controlados a POST /api/client-errors (sin terceros).
//
// - Se activa solo en producción (installGlobalErrorReporting desde main.tsx);
//   en desarrollo los errores ya se ven en la consola.
// - Máximo MAX_REPORTS_PER_PAGE por carga de página y un reporte por huella
//   (mensaje + origen): un error en bucle no inunda el backend.
// - No envía datos personales: solo ruta (sin query ni hash), mensaje, stack,
//   user agent y versión. El userId lo pone el servidor desde la cookie.
// - Nunca lanza: reportar un error no puede provocar otro.

export type ClientErrorSource = "window" | "unhandledrejection" | "route";

const ENDPOINT = "/api/client-errors";
const MAX_REPORTS_PER_PAGE = 5;
const MAX_MESSAGE = 500;
const MAX_STACK = 4000;

let enabled = false;
let sentCount = 0;
const seen = new Set<string>();

function describe(error: unknown): { name: string | null; message: string; stack: string | null } {
  if (error instanceof Error) {
    return { name: error.name, message: error.message || error.name, stack: error.stack ?? null };
  }
  if (error && typeof error === "object") {
    const candidate = error as { status?: unknown; statusText?: unknown; message?: unknown };
    // ErrorResponse de react-router (404 de ruta, loader que lanza Response).
    if (typeof candidate.status === "number") {
      return { name: "RouteErrorResponse", message: `${candidate.status} ${String(candidate.statusText ?? "")}`.trim(), stack: null };
    }
    if (typeof candidate.message === "string") {
      return { name: null, message: candidate.message, stack: null };
    }
  }
  return { name: null, message: String(error ?? "Error desconocido"), stack: null };
}

function appVersion(): string | null {
  const version = (import.meta.env as Record<string, unknown>).VITE_APP_VERSION;
  return typeof version === "string" && version ? version : null;
}

export function reportClientError(error: unknown, source: ClientErrorSource): boolean {
  if (!enabled) return false;
  try {
    const { name, message, stack } = describe(error);
    const key = `${source}|${message}`;
    if (seen.has(key) || sentCount >= MAX_REPORTS_PER_PAGE) return false;
    seen.add(key);
    sentCount += 1;

    const body = JSON.stringify({
      source,
      name,
      message: message.slice(0, MAX_MESSAGE),
      stack: stack ? stack.slice(0, MAX_STACK) : null,
      path: window.location.pathname,
      userAgent: navigator.userAgent.slice(0, 300),
      appVersion: appVersion(),
    });
    void fetch(ENDPOINT, {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body,
    }).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

let installed = false;

/**
 * Activa el reporte (también el de la frontera de rutas) y engancha
 * window.onerror y unhandledrejection. Idempotente.
 */
export function installGlobalErrorReporting(target: Window = window): () => void {
  enabled = true;
  if (installed) return () => undefined;
  installed = true;

  const onError = (event: ErrorEvent) => {
    // Errores de carga de recursos (img/script) no traen `error` ni mensaje útil.
    if (!event.error && !event.message) return;
    reportClientError(event.error ?? event.message, "window");
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    reportClientError(event.reason, "unhandledrejection");
  };
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
    installed = false;
    enabled = false;
  };
}

/** Solo para tests. */
export function resetErrorReporterForTests(): void {
  sentCount = 0;
  seen.clear();
}
