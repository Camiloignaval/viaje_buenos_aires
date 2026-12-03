import crypto from 'node:crypto';
import { getPlatformConfig } from '../../lib/platformConfig.js';
import { requireUser } from '../../lib/platformAuth.js';

// Autorización de /api/admin/**. Dos vías, ambas fail-closed:
//  1. `Authorization: Bearer <ADMIN_API_TOKEN>` (Alaia Studio). Si llega un
//     Bearer y ADMIN_API_TOKEN no está configurado ⇒ 503.
//  2. Sesión normal cuyo email está en ADMIN_EMAILS.
// Sin ninguna de las dos configuradas ⇒ 503 (nunca abierto por defecto).

function digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

export function tokensMatch(provided, expected) {
  if (!provided || !expected) return false;
  // Se comparan digests de largo fijo: timingSafeEqual sin filtrar el largo.
  return crypto.timingSafeEqual(digest(provided), digest(expected));
}

function bearerToken(req) {
  const header = req.headers?.authorization ?? req.headers?.Authorization ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(String(header).trim());
  return match ? match[1].trim() : null;
}

function deny(res, status, error) {
  res.status(status).json({ error });
  return null;
}

/**
 * Devuelve `{ via: 'token' | 'session', email? }` o null (ya respondió).
 */
export async function requireAdmin(req, res, { config = getPlatformConfig(), authenticate = requireUser } = {}) {
  const { apiToken, emails } = config.admin ?? { apiToken: '', emails: [] };
  const token = bearerToken(req);

  if (token) {
    if (!apiToken) return deny(res, 503, 'El acceso de administración no está configurado.');
    if (!tokensMatch(token, apiToken)) return deny(res, 401, 'Token de administración inválido.');
    return { via: 'token' };
  }

  if (!apiToken && emails.length === 0) {
    return deny(res, 503, 'El acceso de administración no está configurado.');
  }

  let session;
  try {
    session = await authenticate(req);
  } catch {
    return deny(res, 401, 'Se requiere autenticación de administración.');
  }
  const email = String(session?.email ?? '').toLowerCase();
  if (!email || !emails.includes(email)) {
    return deny(res, 403, 'No tienes permisos de administración.');
  }
  return { via: 'session', email };
}
