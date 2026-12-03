import { applyCors } from '../../lib/cors.js';
import { createSessionToken, setSessionCookie, verifySessionToken } from '../../lib/platformAuth.js';
import { getAuthCodesCollection, getUsersCollection } from '../../lib/platformMongo.js';
import { sendPlatformError } from '../../lib/platformErrors.js';
import {
  AUTH_CODE_MAX_ATTEMPTS,
  AUTH_CODE_TOO_MANY_ATTEMPTS_MESSAGE,
  authCodeNotExpiredFilter,
  normalizeEmail,
  verifyAuthCodeHash,
} from '../../lib/platformAuthCodes.js';
import { publicUser } from '../../lib/platformUsers.js';

function readBody(req) {
  return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
}

// El driver v6+ devuelve el documento; versiones viejas { value, ok }.
function unwrapFindOneAndUpdate(result) {
  if (result && typeof result === 'object' && 'ok' in result && 'value' in result) return result.value;
  return result ?? null;
}

const INVALID_CODE_MESSAGE = 'Código expirado o inválido.';

export function createVerifyCodeHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authCodesFor = dependencies.getAuthCodesCollection ?? getAuthCodesCollection;
  const usersFor = dependencies.getUsersCollection ?? getUsersCollection;
  const verifyHash = dependencies.verifyAuthCodeHash ?? verifyAuthCodeHash;
  const createToken = dependencies.createSessionToken ?? createSessionToken;
  const verifyToken = dependencies.verifySessionToken ?? verifySessionToken;
  const setCookie = dependencies.setSessionCookie ?? setSessionCookie;
  const clock = dependencies.now ?? (() => Date.now());

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    try {
      const { email: rawEmail, code } = readBody(req);
      const email = normalizeEmail(rawEmail);
      if (!code || typeof code !== 'string') {
        return res.status(400).json({ error: 'Código inválido.' });
      }

      const nowIso = () => new Date(clock()).toISOString();
      const authCodes = await authCodesFor();

      // 1) Reserva atómica de un intento: solo matchea si el código sigue
      //    vigente y le quedan intentos. Así ni requests en paralelo pueden
      //    probar más de AUTH_CODE_MAX_ATTEMPTS códigos.
      const startedAt = nowIso();
      const authCode = unwrapFindOneAndUpdate(
        await authCodes.findOneAndUpdate(
          {
            email,
            consumedAt: null,
            ...authCodeNotExpiredFilter(Date.parse(startedAt)),
            attempts: { $lt: AUTH_CODE_MAX_ATTEMPTS },
          },
          { $inc: { attempts: 1 }, $set: { updatedAt: startedAt } },
          { returnDocument: 'after' },
        ),
      );

      if (!authCode) {
        // ¿Existe pero agotó los intentos? Se invalida para siempre.
        const exhausted = await authCodes.updateOne(
          { email, consumedAt: null, attempts: { $gte: AUTH_CODE_MAX_ATTEMPTS } },
          { $set: { consumedAt: startedAt, invalidatedReason: 'too_many_attempts', updatedAt: startedAt } },
        );
        const message = exhausted?.modifiedCount > 0 ? AUTH_CODE_TOO_MANY_ATTEMPTS_MESSAGE : INVALID_CODE_MESSAGE;
        return res.status(401).json({ error: message });
      }

      if (!verifyHash(email, code, authCode.codeHash)) {
        if ((authCode.attempts ?? 0) >= AUTH_CODE_MAX_ATTEMPTS) {
          await authCodes.updateOne(
            { _id: authCode._id, consumedAt: null },
            { $set: { consumedAt: startedAt, invalidatedReason: 'too_many_attempts', updatedAt: startedAt } },
          );
          return res.status(401).json({ error: AUTH_CODE_TOO_MANY_ATTEMPTS_MESSAGE });
        }
        return res.status(401).json({ error: INVALID_CODE_MESSAGE });
      }

      // 2) Consumo atómico: si dos requests correctas llegan juntas, solo una
      //    gana; la otra recibe 401.
      const now = nowIso();
      const consumed = unwrapFindOneAndUpdate(
        await authCodes.findOneAndUpdate(
          { _id: authCode._id, consumedAt: null, codeHash: authCode.codeHash },
          { $set: { consumedAt: now, updatedAt: now } },
          { returnDocument: 'after' },
        ),
      );
      if (!consumed) {
        return res.status(401).json({ error: INVALID_CODE_MESSAGE });
      }

      const users = await usersFor();
      const userUpdate = {
        $setOnInsert: { email, name: null, avatarUrl: null, createdAt: now },
        $set: { updatedAt: now, lastLoginAt: now, emailVerifiedAt: now },
      };
      try {
        await users.updateOne({ email }, userUpdate, { upsert: true });
      } catch (error) {
        // Índice único users.email + dos logins simultáneos de un usuario
        // nuevo: el upsert perdedor choca; reintentar ya actualiza el existente.
        if (error?.code !== 11000) throw error;
        await users.updateOne({ email }, userUpdate, { upsert: true });
      }
      const user = await users.findOne({ email });

      // `sessionVersion` (0 si el usuario nunca cerró sesión) viaja en el JWT:
      // requireUser rechaza tokens de una versión anterior (logout = revocar).
      const token = createToken({
        id: String(user._id),
        email: user.email,
        sessionVersion: Number(user.sessionVersion) || 0,
      });
      const session = verifyToken(token);
      setCookie(res, token);
      return res.status(200).json({ user: publicUser(user), expiresAt: session.expiresAt });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createVerifyCodeHandler();
