import { applyCors } from '../../lib/cors.js';
import {
  clearSessionCookie,
  getSessionToken,
  normalizeSessionVersion,
  verifySessionToken,
} from '../../lib/platformAuth.js';
import { getUsersCollection, toObjectId } from '../../lib/platformMongo.js';
import { publicUser } from '../../lib/platformUsers.js';

export function createSessionHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const verifyToken = dependencies.verifySessionToken ?? verifySessionToken;
  const usersFor = dependencies.getUsersCollection ?? getUsersCollection;

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    try {
      const token = getSessionToken(req);
      if (!token) {
        return res.status(200).json({ user: null });
      }

      const session = verifyToken(token);
      const users = await usersFor();
      const user = await users.findOne({ _id: toObjectId(session.userId, 'userId') });

      // Sesión revocada (logout en otro dispositivo): se borra la cookie vieja.
      if (user && normalizeSessionVersion(user.sessionVersion) !== session.sessionVersion) {
        clearSessionCookie(res);
        return res.status(200).json({ user: null });
      }

      return res.status(200).json({ user: user ? publicUser(user) : null });
    } catch {
      return res.status(200).json({ user: null });
    }
  };
}

export default createSessionHandler();
