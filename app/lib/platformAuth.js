import crypto from 'node:crypto';
import { getTripsCollection, getUsersCollection, toObjectId } from './platformMongo.js';
import { getPlatformConfig, requireConfigValue } from './platformConfig.js';
import { sendPlatformError } from './platformErrors.js';

export const SESSION_COOKIE_NAME = 'alaia_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

export class AuthError extends Error {
  constructor(message = 'No autenticado.', statusCode = 401) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
  }
}

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function decodeBase64url(input) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function getJwtSecret(secret = getPlatformConfig().auth.jwtSecret) {
  return requireConfigValue(secret, 'ALAIA_JWT_SECRET');
}

function sign(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function constantTimeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function createSessionToken(user, { secret, now = Date.now(), ttlSeconds = SESSION_TTL_SECONDS } = {}) {
  if (!user?.id || !user?.email) {
    throw new Error('createSessionToken requiere user.id y user.email.');
  }

  const issuedAt = Math.floor(now / 1000);
  const payload = {
    sub: String(user.id),
    email: String(user.email).toLowerCase(),
    // Versión de sesión del usuario al firmar. Logout la incrementa en Mongo
    // y requireUser rechaza tokens con otra versión (revocación).
    sv: normalizeSessionVersion(user.sessionVersion),
    iat: issuedAt,
    exp: issuedAt + ttlSeconds,
  };
  const header = { alg: 'HS256', typ: 'JWT' };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  return `${unsigned}.${sign(unsigned, getJwtSecret(secret))}`;
}

export function verifySessionToken(token, { secret, now = Date.now() } = {}) {
  if (!token || typeof token !== 'string') {
    throw new AuthError();
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AuthError('Sesión inválida.');
  }

  const [encodedHeader, encodedPayload, signature] = parts;
  const unsigned = `${encodedHeader}.${encodedPayload}`;
  const expected = sign(unsigned, getJwtSecret(secret));
  if (!constantTimeEqual(signature, expected)) {
    throw new AuthError('Sesión inválida.');
  }

  const header = JSON.parse(decodeBase64url(encodedHeader));
  if (header.alg !== 'HS256' || header.typ !== 'JWT') {
    throw new AuthError('Sesión inválida.');
  }

  const payload = JSON.parse(decodeBase64url(encodedPayload));
  if (!payload.sub || !payload.email || !payload.exp) {
    throw new AuthError('Sesión inválida.');
  }
  if (payload.exp <= Math.floor(now / 1000)) {
    throw new AuthError('Sesión expirada.');
  }

  return {
    userId: payload.sub,
    email: payload.email,
    // Tokens emitidos antes de existir `sv` equivalen a la versión 0.
    sessionVersion: normalizeSessionVersion(payload.sv),
    expiresAt: new Date(payload.exp * 1000).toISOString(),
  };
}

export function normalizeSessionVersion(value) {
  const version = Number(value);
  return Number.isSafeInteger(version) && version >= 0 ? version : 0;
}

export const SESSION_REVOKED_MESSAGE = 'Tu sesión se cerró. Inicia sesión de nuevo.';

/**
 * Comprueba que la sesión siga vigente en Mongo: el usuario existe y su
 * `sessionVersion` coincide con la del token. Una sola lectura por request
 * (proyección mínima). Lanza AuthError si la sesión fue revocada.
 */
export async function assertSessionCurrent(session, { getUsersCollection: usersFor = getUsersCollection } = {}) {
  let userId;
  try {
    userId = toObjectId(session.userId, 'userId');
  } catch {
    throw new AuthError('Sesión inválida.');
  }
  const users = await usersFor();
  const user = await users.findOne({ _id: userId }, { projection: { sessionVersion: 1 } });
  if (!user || normalizeSessionVersion(user.sessionVersion) !== session.sessionVersion) {
    throw new AuthError(SESSION_REVOKED_MESSAGE);
  }
  return session;
}

/**
 * Revoca TODAS las sesiones del usuario (todos los dispositivos): incrementa
 * `sessionVersion`, con lo que cualquier JWT firmado antes deja de valer.
 */
// Solo revoca si el token presentado sigue vigente (misma versión): un token
// ya revocado/robado no puede usarse para seguir cerrando las sesiones nuevas.
export async function revokeUserSessions(
  session,
  { getUsersCollection: usersFor = getUsersCollection, now = () => new Date().toISOString() } = {},
) {
  const version = normalizeSessionVersion(session?.sessionVersion);
  const users = await usersFor();
  const result = await users.updateOne(
    {
      _id: toObjectId(session?.userId, 'userId'),
      // Usuarios previos a esta columna no tienen el campo: equivalen a 0.
      sessionVersion: version === 0 ? { $in: [0, null] } : version,
    },
    { $inc: { sessionVersion: 1 }, $set: { sessionsRevokedAt: now() } },
  );
  return (result?.matchedCount ?? 0) > 0;
}

export function parseCookies(cookieHeader = '') {
  return Object.fromEntries(
    String(cookieHeader)
      .split(';')
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const index = pair.indexOf('=');
        if (index === -1) {
          return [decodeURIComponent(pair), ''];
        }
        return [decodeURIComponent(pair.slice(0, index)), decodeURIComponent(pair.slice(index + 1))];
      })
  );
}

export function serializeCookie(name, value, { maxAge, httpOnly = true, secure = process.env.NODE_ENV === 'production', sameSite = 'Lax', path = '/' } = {}) {
  const parts = [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (Number.isFinite(maxAge)) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  return parts.join('; ');
}

function appendSetCookie(res, cookie) {
  const previous = res.getHeader?.('Set-Cookie');
  const next = previous ? (Array.isArray(previous) ? [...previous, cookie] : [previous, cookie]) : cookie;
  res.setHeader('Set-Cookie', next);
}

export function setSessionCookie(res, token, { maxAge = SESSION_TTL_SECONDS } = {}) {
  appendSetCookie(res, serializeCookie(SESSION_COOKIE_NAME, token, { maxAge }));
}

export function clearSessionCookie(res) {
  appendSetCookie(res, serializeCookie(SESSION_COOKIE_NAME, '', { maxAge: 0 }));
}

export function getSessionToken(req) {
  return req.cookies?.[SESSION_COOKIE_NAME] ?? parseCookies(req.headers?.cookie)[SESSION_COOKIE_NAME] ?? null;
}

export function sendAuthError(res, error = new AuthError()) {
  const statusCode = error.statusCode ?? 401;
  return res.status(statusCode).json({ error: error.message });
}

export async function requireUser(req, res, options = {}) {
  let session;
  try {
    try {
      session = verifySessionToken(getSessionToken(req), options);
    } catch (error) {
      // Token corrupto (JSON inválido, etc.) también es "sesión inválida".
      throw error instanceof AuthError ? error : new AuthError('Sesión inválida.');
    }
    return await assertSessionCurrent(session, options);
  } catch (error) {
    if (!res) throw error;
    if (error instanceof AuthError) {
      sendAuthError(res, error);
    } else {
      // Falla de infraestructura (Mongo caído…): 5xx genérico, sin filtrar
      // el mensaje interno y sin hacerle creer al cliente que se deslogueó.
      sendPlatformError(res, error);
    }
    return null;
  }
}

export async function requireTripMember(req, res, tripId, options = {}) {
  const user = await requireUser(req, res, options);
  if (!user) {
    return null;
  }

  // Un tripId mal formado es un 400 explícito, no una excepción sin capturar
  // (que terminaba en 500 crudo en los handlers que llaman esto fuera del try).
  let tripObjectId;
  let userObjectId;
  try {
    tripObjectId = toObjectId(tripId, 'tripId');
    userObjectId = toObjectId(user.userId, 'userId');
  } catch (cause) {
    const error = new AuthError('Viaje inválido.', 400);
    if (res) {
      sendAuthError(res, error);
      return null;
    }
    throw cause;
  }

  const trips = await getTripsCollection();
  const trip = await trips.findOne({
    _id: tripObjectId,
    'members.userId': userObjectId,
  });

  if (!trip) {
    const error = new AuthError('No tienes acceso a este viaje.', 403);
    if (res) {
      sendAuthError(res, error);
      return null;
    }
    throw error;
  }

  const member = trip.members?.find((item) => String(item.userId) === String(userObjectId));
  return { user, trip, role: member?.role ?? null };
}

export async function requireTripRole(req, res, tripId, allowedRoles, options = {}) {
  const context = await requireTripMember(req, res, tripId, options);
  if (!context) {
    return null;
  }

  if (!allowedRoles.includes(context.role)) {
    const error = new AuthError('No tienes permisos para esta acción.', 403);
    if (res) {
      sendAuthError(res, error);
      return null;
    }
    throw error;
  }

  return context;
}
