import crypto from 'node:crypto';
import { sendVerifyEmail } from './email/senders/sendVerifyEmail.js';
import { getPlatformConfig, requireConfigValue } from './platformConfig.js';
import { EmailDeliveryError, ValidationError } from './platformErrors.js';

export const AUTH_CODE_TTL_SECONDS = 60 * 10;
export const AUTH_CODE_LENGTH = 6;

export function normalizeEmail(email) {
  const normalized = String(email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new ValidationError('Email inválido.');
  }
  return normalized;
}

export function generateAuthCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(AUTH_CODE_LENGTH, '0');
}

function getCodeSecret(secret = getPlatformConfig().auth.authCodeSecret || getPlatformConfig().auth.jwtSecret) {
  return requireConfigValue(secret, 'ALAIA_AUTH_CODE_SECRET o ALAIA_JWT_SECRET');
}

export function hashAuthCode(email, code, { secret } = {}) {
  const normalizedEmail = normalizeEmail(email);
  return crypto
    .createHmac('sha256', getCodeSecret(secret))
    .update(`${normalizedEmail}:${code}`)
    .digest('hex');
}

export function verifyAuthCodeHash(email, code, expectedHash, { secret } = {}) {
  if (!expectedHash || typeof expectedHash !== 'string') {
    return false;
  }
  const received = Buffer.from(hashAuthCode(email, code, { secret }));
  const expected = Buffer.from(expectedHash);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

// `expiresAt` se guarda como Date BSON para que el índice TTL de Mongo
// (`authCodes.expiresAt`, expireAfterSeconds: 0) borre los códigos vencidos.
// Documentos anteriores lo guardaban como string ISO: ver
// `authCodeNotExpiredFilter`.
export function authCodeExpiresAt({ now = Date.now(), ttlSeconds = AUTH_CODE_TTL_SECONDS } = {}) {
  return new Date(now + ttlSeconds * 1000);
}

/**
 * Filtro "todavía vigente" compatible con ambos formatos de `expiresAt`.
 * Mongo compara por tipo (type bracketing): `$gt: Date` solo matchea Dates y
 * `$gt: string` solo strings, así que el `$or` cubre los documentos nuevos y
 * los heredados sin falsos positivos.
 */
export function authCodeNotExpiredFilter(nowMs = Date.now()) {
  const now = new Date(nowMs);
  return { $or: [{ expiresAt: { $gt: now } }, { expiresAt: { $gt: now.toISOString() } }] };
}

/** Lee `expiresAt` en cualquiera de los dos formatos; null si es inválido. */
export function authCodeExpiresAtMs(value) {
  return toMs(value);
}

// --- Límites anti fuerza bruta / anti spam -------------------------------
// Un solo documento por email en `authCodes` (request-code hace upsert por
// email). Ese documento guarda también la ventana de envíos de la última hora.
export const AUTH_CODE_MAX_ATTEMPTS = 5;
export const AUTH_CODE_RESEND_COOLDOWN_SECONDS = 60;
export const AUTH_CODE_MAX_SENDS_PER_HOUR = 5;
const ONE_HOUR_MS = 60 * 60 * 1000;

export const AUTH_CODE_COOLDOWN_MESSAGE = 'Espera un momento antes de pedir otro código.';
export const AUTH_CODE_HOURLY_LIMIT_MESSAGE =
  'Pediste demasiados códigos en la última hora. Intenta de nuevo más tarde.';
export const AUTH_CODE_TOO_MANY_ATTEMPTS_MESSAGE = 'Demasiados intentos. Pide un código nuevo.';

function toMs(value) {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Decide si se puede emitir un código nuevo dado el documento existente de
 * ese email (o null). Pura: no toca la base.
 */
export function evaluateAuthCodeRequest(existing, { now = Date.now() } = {}) {
  const createdAtMs = toMs(existing?.createdAt);
  if (
    existing &&
    !existing.consumedAt &&
    createdAtMs != null &&
    now - createdAtMs < AUTH_CODE_RESEND_COOLDOWN_SECONDS * 1000
  ) {
    return { allowed: false, reason: 'cooldown', message: AUTH_CODE_COOLDOWN_MESSAGE };
  }

  const windowStartMs = toMs(existing?.sendWindowStartedAt);
  if (windowStartMs != null && now - windowStartMs < ONE_HOUR_MS) {
    const sendCount = Number(existing.sendCount) || 0;
    if (sendCount >= AUTH_CODE_MAX_SENDS_PER_HOUR) {
      return { allowed: false, reason: 'hourly_limit', message: AUTH_CODE_HOURLY_LIMIT_MESSAGE };
    }
    return { allowed: true, sendWindowStartedAt: new Date(windowStartMs).toISOString(), sendCount: sendCount + 1 };
  }
  return { allowed: true, sendWindowStartedAt: new Date(now).toISOString(), sendCount: 1 };
}

// El código de acceso es un correo ESENCIAL: sin él nadie puede iniciar
// sesión. Por eso no respeta ENABLE_TRANSACTIONAL_EMAILS (que apaga el resto
// de correos transaccionales): si el flag está apagado se envía directo por
// Resend con el mismo template.
async function sendAuthCodeEmailDirect({ email, code }) {
  const [{ getResendClient, getEmailFrom, getDefaultReplyTo }, { renderTemplate }, { VerifyEmail }] =
    await Promise.all([
      import('./email/resend.js'),
      import('./email/templates.js'),
      import('../src/email/index.js'),
    ]);
  const { html, text } = await renderTemplate(VerifyEmail, { code });
  const replyTo = getDefaultReplyTo();
  const { data, error } = await getResendClient().emails.send({
    from: getEmailFrom(),
    to: email,
    subject: 'Confirma tu correo en Alaia',
    html,
    text,
    ...(replyTo ? { replyTo } : {}),
  });
  if (error) {
    return { success: false, error: error.message ?? 'Resend rechazó el envío.' };
  }
  return { success: true, id: data?.id };
}

export async function deliverAuthCode(email, code, dependencies = {}) {
  const config = dependencies.config ?? getPlatformConfig();
  const sendVerify = dependencies.sendVerifyEmail ?? sendVerifyEmail;
  const sendDirect = dependencies.sendAuthCodeEmailDirect ?? sendAuthCodeEmailDirect;
  const env = dependencies.env ?? process.env;
  const logger = dependencies.logger ?? console;

  // Con RESEND_API_KEY el código sale por mail real con el template
  // VerifyEmail. Sin esa key, en desarrollo queda visible en logs; en
  // producción se exige configurar un proveedor.
  if (config.email.resendApiKey) {
    let result = await sendVerify({ email, code });
    if (result?.skipped && result.reason === 'TRANSACTIONAL_EMAILS_DISABLED') {
      result = await sendDirect({ email, code });
    }
    if (!result?.success) {
      logger.error('[alaia-auth] No se pudo enviar el código de acceso.', { error: result?.error ?? 'unknown' });
      throw new EmailDeliveryError('No pudimos enviar el código. Intenta de nuevo en unos minutos.');
    }
    return { delivery: 'resend' };
  }
  // Nunca se imprimen códigos en producción, aunque ALAIA_AUTH_CODE_DELIVERY=console.
  if (env.NODE_ENV !== 'production') {
    logger.info(`[alaia-auth] Código de acceso para ${email}: ${code}`);
    return { delivery: 'console' };
  }
  throw new Error('Falta configurar proveedor de email para enviar códigos de acceso.');
}
