// Reintentos con espera exponencial (Auditoría 2026-12). Si Cloudinary o el
// backend están caídos, el polling de 20 s no debe martillarlos: cada foto y
// cada viaje esperan 20 s → 40 s → 80 s … hasta 15 min entre intentos. Se
// persiste en localStorage (namespaced por scope) para que un reload no
// reinicie la cuenta. Un éxito limpia la entrada; volver a tener red (`online`)
// o un "Reintentar" explícito de la persona limpia todo el scope.

export const RETRY_BASE_DELAY_MS = 20_000;
export const RETRY_MAX_DELAY_MS = 15 * 60_000;

export interface RetryEntry {
  failures: number;
  /** Epoch ms a partir del cual se puede volver a intentar. */
  nextRetryAt: number;
}

type RetryMap = Record<string, RetryEntry>;

export const TRIP_RETRY_KEY = "sync";

export function photoRetryKey(photoId: string): string {
  return `photo:${photoId}`;
}

function storageKey(scope: string): string {
  return `alaia:sync-backoff:${scope}`;
}

/** Espera tras `failures` fallos seguidos: 20 s, 40 s, 80 s … tope 15 min. */
export function retryDelayMs(failures: number): number {
  if (failures <= 0) return 0;
  const delay = RETRY_BASE_DELAY_MS * 2 ** Math.min(failures - 1, 30);
  return Math.min(delay, RETRY_MAX_DELAY_MS);
}

function load(scope: string): RetryMap {
  try {
    const raw = window.localStorage.getItem(storageKey(scope));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as RetryMap) : {};
  } catch {
    return {};
  }
}

function save(scope: string, map: RetryMap): void {
  try {
    if (Object.keys(map).length === 0) window.localStorage.removeItem(storageKey(scope));
    else window.localStorage.setItem(storageKey(scope), JSON.stringify(map));
  } catch {
    // Un storage que no acepta escrituras nunca rompe el sync.
  }
}

export function getRetryEntry(scope: string, key: string): RetryEntry | null {
  return load(scope)[key] ?? null;
}

/** ¿Ya pasó la espera de esta foto/viaje? Sin fallos previos, siempre sí. */
export function isRetryDue(scope: string, key: string, now: number = Date.now()): boolean {
  const entry = load(scope)[key];
  return !entry || now >= entry.nextRetryAt;
}

/** Registra un fallo y devuelve la nueva entrada (espera duplicada). */
export function recordRetryFailure(scope: string, key: string, now: number = Date.now()): RetryEntry {
  const map = load(scope);
  const failures = (map[key]?.failures ?? 0) + 1;
  const entry = { failures, nextRetryAt: now + retryDelayMs(failures) };
  map[key] = entry;
  save(scope, map);
  return entry;
}

/** Un éxito limpia la espera de esa foto/viaje. */
export function clearRetry(scope: string, key: string): void {
  const map = load(scope);
  if (key in map) {
    delete map[key];
    save(scope, map);
  }
}

/** Volvió la red o la persona pidió reintentar: todo vuelve a intentarse ya. */
export function resetAllRetries(scope: string): void {
  save(scope, {});
}
