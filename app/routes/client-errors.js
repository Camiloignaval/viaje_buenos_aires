import { applyCors } from '../lib/cors.js';
import { getSessionToken, verifySessionToken } from '../lib/platformAuth.js';
import {
  CLIENT_ERROR_MAX_BODY_BYTES,
  createRateLimiter,
  recordError,
  sanitizeClientErrorReport,
} from '../lib/clientErrors.js';

// POST /api/client-errors — reporte de errores no controlados del frontend.
// Público (un error puede ocurrir antes de iniciar sesión), por eso:
//   · cuerpo limitado a 8 KB;
//   · rate limit en memoria por usuario (si hay sesión) o por IP;
//   · nunca se guarda la IP ni el email, solo el userId de la cookie.
// Responde 202 aunque el registro falle: el cliente no reintenta.

function clientIp(req) {
  const forwarded = req.headers?.['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : String(forwarded ?? '').split(',')[0];
  return first.trim() || req.socket?.remoteAddress || 'unknown';
}

function readBody(req) {
  if (typeof req.body === 'string') return { raw: req.body, parse: () => JSON.parse(req.body || '{}') };
  const value = req.body ?? {};
  return { raw: JSON.stringify(value), parse: () => value };
}

function sessionUserId(req, verifyToken) {
  const token = getSessionToken(req);
  if (!token) return null;
  try {
    return verifyToken(token).userId;
  } catch {
    return null;
  }
}

export function createClientErrorsHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const verifyToken = dependencies.verifySessionToken ?? verifySessionToken;
  const record = dependencies.recordError ?? recordError;
  const allow = dependencies.rateLimiter ?? createRateLimiter();
  const clock = dependencies.now ?? (() => Date.now());

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const declaredLength = Number(req.headers?.['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > CLIENT_ERROR_MAX_BODY_BYTES) {
      return res.status(413).json({ error: 'Reporte demasiado grande.' });
    }

    let body;
    try {
      const { raw, parse } = readBody(req);
      if (Buffer.byteLength(raw ?? '', 'utf8') > CLIENT_ERROR_MAX_BODY_BYTES) {
        return res.status(413).json({ error: 'Reporte demasiado grande.' });
      }
      body = parse();
    } catch {
      return res.status(400).json({ error: 'Reporte inválido.' });
    }

    const report = sanitizeClientErrorReport(body);
    if (!report) {
      return res.status(400).json({ error: 'Reporte inválido.' });
    }

    const userId = sessionUserId(req, verifyToken);
    const now = clock();
    // Se limita por IP siempre (evita rotar cookies) y además por usuario.
    const allowedIp = allow(`ip:${clientIp(req)}`, now);
    const allowedUser = userId ? allow(`user:${userId}`, now) : true;
    if (!allowedIp || !allowedUser) {
      return res.status(429).json({ error: 'Demasiados reportes.' });
    }

    await record(report, { userId, now });
    return res.status(202).json({ ok: true });
  };
}

export default createClientErrorsHandler();
