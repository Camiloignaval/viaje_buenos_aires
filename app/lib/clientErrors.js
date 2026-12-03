import crypto from 'node:crypto';

// Monitoreo de errores sin terceros.
//
// - El cliente reporta errores no controlados (window.onerror,
//   unhandledrejection, frontera de error de rutas) a POST /api/client-errors.
// - El servidor registra sus 500 inesperados (lib/platformErrors.js).
// Ambos terminan en la colección `clientErrors` (TTL 30 días, índice en
// lib/platformMongo.js) y, con ENABLE_SYSTEM_ALERTS + OPERATIONS_ALERT_EMAIL,
// en un correo de alerta: como máximo uno por huella (fingerprint) por hora.
//
// Privacidad: no se guarda IP, email ni query strings. Solo userId (si hay
// sesión), la ruta normalizada (ids/tokens largos → ":id") y el mensaje con
// emails enmascarados.

export const CLIENT_ERROR_SOURCES = Object.freeze(['window', 'unhandledrejection', 'route', 'server']);
export const CLIENT_ERROR_MAX_BODY_BYTES = 8 * 1024;
export const CLIENT_ERROR_RATE_LIMIT = Object.freeze({ max: 10, windowMs: 60 * 1000 });

const LIMITS = Object.freeze({ message: 500, stack: 4000, path: 200, userAgent: 300, appVersion: 50, name: 80 });
const EMAIL_PATTERN = /[^\s@"'<>()]+@[^\s@"'<>()]+\.[^\s@"'<>()]+/g;
// Segmentos que parecen ids o tokens (ObjectId, tokens de invitación, uuids…).
const ID_SEGMENT_PATTERN = /^(?=.*\d)[A-Za-z0-9_-]{16,}$|^[0-9a-f-]{32,}$/i;

function clip(value, max) {
  if (value == null) return null;
  const text = String(value).replace(EMAIL_PATTERN, '[email]');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Solo el pathname, sin query ni hash, con ids/tokens largos reemplazados. */
export function normalizeErrorPath(value) {
  if (!value || typeof value !== 'string') return null;
  let pathname;
  try {
    pathname = new URL(value, 'https://alaia.invalid').pathname;
  } catch {
    return null;
  }
  const normalized = pathname
    .split('/')
    .map((segment) => (ID_SEGMENT_PATTERN.test(segment) ? ':id' : segment))
    .join('/');
  return clip(normalized, LIMITS.path);
}

/**
 * Valida y recorta el reporte del cliente. Devuelve null si no tiene lo
 * mínimo (un mensaje). Ignora cualquier campo no listado.
 */
export function sanitizeClientErrorReport(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const message = typeof input.message === 'string' ? input.message.trim() : '';
  if (!message) return null;
  const source = CLIENT_ERROR_SOURCES.includes(input.source) && input.source !== 'server' ? input.source : 'window';
  return {
    source,
    name: typeof input.name === 'string' ? clip(input.name, LIMITS.name) : null,
    message: clip(message, LIMITS.message),
    stack: typeof input.stack === 'string' ? clip(input.stack, LIMITS.stack) : null,
    path: normalizeErrorPath(input.path ?? input.url),
    userAgent: typeof input.userAgent === 'string' ? clip(input.userAgent, LIMITS.userAgent) : null,
    appVersion: typeof input.appVersion === 'string' ? clip(input.appVersion, LIMITS.appVersion) : null,
  };
}

/**
 * Huella estable del error: misma fuente + mensaje (sin números variables)
 * + primer frame del stack (sin línea/columna ni hash de build).
 */
export function errorFingerprint({ source, name, message, stack }) {
  const normalizedMessage = String(message ?? '').replace(/\d+/g, 'N');
  const firstFrame =
    String(stack ?? '')
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.startsWith('at ') || line.includes('@')) ?? '';
  const normalizedFrame = firstFrame.replace(/:\d+:\d+\)?$/, '').replace(/-[A-Za-z0-9_]{8}\.js/, '.js');
  return crypto
    .createHash('sha256')
    .update(`${source}|${name ?? ''}|${normalizedMessage}|${normalizedFrame}`)
    .digest('hex')
    .slice(0, 16);
}

/** Rate limit en memoria por clave (userId o IP). Por instancia: best-effort. */
export function createRateLimiter({ max = CLIENT_ERROR_RATE_LIMIT.max, windowMs = CLIENT_ERROR_RATE_LIMIT.windowMs, maxKeys = 5000 } = {}) {
  const hits = new Map();
  return function allow(key, now = Date.now()) {
    const bucket = hits.get(key);
    if (!bucket || now - bucket.startedAt >= windowMs) {
      if (hits.size >= maxKeys) {
        for (const [storedKey, stored] of hits) {
          if (now - stored.startedAt >= windowMs) hits.delete(storedKey);
        }
        if (hits.size >= maxKeys) hits.delete(hits.keys().next().value);
      }
      hits.set(key, { startedAt: now, count: 1 });
      return true;
    }
    bucket.count += 1;
    return bucket.count <= max;
  };
}

export function systemAlertIdempotencyKey(fingerprint, now = Date.now()) {
  const hourBucket = new Date(now).toISOString().slice(0, 13); // 2026-12-03T14
  return `system-alert:${fingerprint}:${hourBucket}`;
}

async function defaultDependencies() {
  const [{ getClientErrorsCollection, isPlatformMongoConfigured }, { getPlatformConfig }, { notifySystemAlert }] =
    await Promise.all([
      import('./platformMongo.js'),
      import('./platformConfig.js'),
      import('./notifications/notificationService.js'),
    ]);
  return { getClientErrorsCollection, isPlatformMongoConfigured, getPlatformConfig, notifySystemAlert };
}

/**
 * Guarda el error y, si corresponde, dispara la alerta (deduplicada por hora
 * vía la idempotencia de notificationService). Nunca lanza.
 */
export async function recordError(report, { userId = null, now = Date.now(), logger = console, ...overrides } = {}) {
  try {
    const deps = { ...(await defaultDependencies()), ...overrides };
    if (!deps.isPlatformMongoConfigured()) return { recorded: false, reason: 'MONGO_NOT_CONFIGURED' };

    const fingerprint = errorFingerprint(report);
    const document = { ...report, fingerprint, userId: userId ?? null, createdAt: new Date(now) };
    const collection = await deps.getClientErrorsCollection();
    await collection.insertOne(document);

    let alert = null;
    const config = deps.getPlatformConfig();
    if (config.flags?.enableSystemAlerts && config.email?.operationsAlertEmail) {
      alert = await deps
        .notifySystemAlert(
          {
            fingerprint,
            idempotencyKey: systemAlertIdempotencyKey(fingerprint, now),
            report: document,
          },
          { config },
        )
        .catch((error) => {
          logger.error('[client-errors] No se pudo enviar la alerta.', { error: error?.message ?? 'unknown' });
          return null;
        });
    }
    return { recorded: true, fingerprint, alert };
  } catch (error) {
    logger.error('[client-errors] No se pudo registrar el error.', { error: error?.message ?? 'unknown' });
    return { recorded: false, reason: 'RECORD_FAILED' };
  }
}

/** Reporte de un 500 inesperado del servidor (sin datos de la request). */
export function serverErrorReport(error) {
  return {
    source: 'server',
    name: clip(error?.name ?? 'Error', LIMITS.name),
    message: clip(error?.message ?? String(error), LIMITS.message),
    stack: typeof error?.stack === 'string' ? clip(error.stack, LIMITS.stack) : null,
    path: null,
    userAgent: null,
    appVersion: null,
  };
}

export function recordServerError(error, options = {}) {
  return recordError(serverErrorReport(error), options);
}
