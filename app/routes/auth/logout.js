import { applyCors } from '../../lib/cors.js';
import {
  clearSessionCookie,
  getSessionToken,
  revokeUserSessions,
  verifySessionToken,
} from '../../lib/platformAuth.js';

// Cerrar sesión = cerrar sesión en TODOS los dispositivos de esa cuenta.
//
// Las sesiones son JWT de 30 días en cookie; borrar la cookie no invalida una
// copia robada ni la sesión abierta en otro teléfono. Por eso el logout
// incrementa `users.sessionVersion` y requireUser rechaza cualquier token con
// una versión anterior. Se eligió esta semántica (en lugar de un logout local
// + un `/logout-all` aparte) porque no requiere UI nueva y garantiza que
// "Cerrar sesión" siempre revoca de verdad.
//
// Si el token ya no es válido (expirado, revocado, firma rota) o Mongo falla,
// igual se borra la cookie: el usuario siempre queda deslogueado en este
// dispositivo.
export function createLogoutHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const verifyToken = dependencies.verifySessionToken ?? verifySessionToken;
  const revoke = dependencies.revokeUserSessions ?? revokeUserSessions;
  const logger = dependencies.logger ?? console;

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    let revoked = false;
    const token = getSessionToken(req);
    if (token) {
      let session = null;
      try {
        session = verifyToken(token);
      } catch {
        session = null;
      }
      if (session) {
        try {
          revoked = await revoke(session);
        } catch (error) {
          logger.error('[alaia-auth] No se pudieron revocar las sesiones.', {
            error: error?.message ?? 'unknown',
          });
        }
      }
    }

    clearSessionCookie(res);
    return res.status(200).json({ ok: true, revoked });
  };
}

export default createLogoutHandler();
