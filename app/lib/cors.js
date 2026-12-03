// CORS restringido. La app y la API viven en el mismo origen (Vercel), así
// que las requests normales son same-origin y no dependen de estos headers:
// el navegador solo los mira en requests cross-origin.
//
// Solo se habilita explícitamente:
//   · el origen de APP_BASE_URL (p. ej. un dominio propio apuntando a la API);
//   · http(s)://localhost / 127.0.0.1 en cualquier puerto, FUERA de producción.
// Cualquier otro origen no recibe Access-Control-Allow-Origin y el navegador
// bloquea la respuesta. Requests sin header Origin (same-origin GET, curl,
// server-to-server) siguen funcionando igual: nunca se rechazan acá.

const LOCALHOST_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function originOf(url) {
  if (!url) return null;
  try {
    return new URL(String(url).trim()).origin;
  } catch {
    return null;
  }
}

function isProduction(env) {
  return env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production';
}

export function isAllowedCorsOrigin(origin, env = process.env) {
  if (!origin || typeof origin !== 'string') return false;
  const appOrigin = originOf(env.APP_BASE_URL);
  if (appOrigin && origin === appOrigin) return true;
  return !isProduction(env) && LOCALHOST_ORIGIN.test(origin);
}

export function applyCors(req, res, { env = process.env } = {}) {
  const origin = req.headers?.origin;
  res.setHeader('Vary', 'Origin');
  if (isAllowedCorsOrigin(origin, env)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true; // ya se respondió, el handler debe cortar acá
  }
  return false;
}
