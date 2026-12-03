import { applyCors } from '../../lib/cors.js';
import { getAuthCodesCollection } from '../../lib/platformMongo.js';
import { RateLimitError, sendPlatformError } from '../../lib/platformErrors.js';
import {
  authCodeExpiresAt,
  deliverAuthCode,
  evaluateAuthCodeRequest,
  generateAuthCode,
  hashAuthCode,
  normalizeEmail,
} from '../../lib/platformAuthCodes.js';

function readBody(req) {
  return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
}

export function createRequestCodeHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const collectionFor = dependencies.getAuthCodesCollection ?? getAuthCodesCollection;
  const deliver = dependencies.deliverAuthCode ?? deliverAuthCode;
  const generate = dependencies.generateAuthCode ?? generateAuthCode;
  const hash = dependencies.hashAuthCode ?? hashAuthCode;
  const clock = dependencies.now ?? (() => Date.now());

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    try {
      const { email: rawEmail } = readBody(req);
      const email = normalizeEmail(rawEmail);
      const nowMs = clock();
      const now = new Date(nowMs).toISOString();

      const authCodes = await collectionFor();
      const existing = await authCodes.findOne({ email });
      const decision = evaluateAuthCodeRequest(existing, { now: nowMs });
      if (!decision.allowed) {
        throw new RateLimitError(decision.message);
      }

      const code = generate();
      const update = {
        $set: {
          email,
          codeHash: hash(email, code),
          expiresAt: authCodeExpiresAt({ now: nowMs }),
          consumedAt: null,
          attempts: 0,
          sendWindowStartedAt: decision.sendWindowStartedAt,
          sendCount: decision.sendCount,
          createdAt: now,
          updatedAt: now,
        },
      };

      if (existing) {
        // Condicionado al estado leído: si otra request emitió un código entre
        // medio, esta no matchea y se trata como cooldown (sin pisar nada).
        const result = await authCodes.updateOne(
          { _id: existing._id, createdAt: existing.createdAt ?? null },
          update,
        );
        if (result && result.matchedCount === 0) {
          throw new RateLimitError();
        }
      } else {
        try {
          await authCodes.updateOne({ email }, update, { upsert: true });
        } catch (error) {
          // Índice único en authCodes.email: dos requests simultáneas para un
          // email nuevo → la segunda pierde.
          if (error?.code === 11000) throw new RateLimitError();
          throw error;
        }
      }

      await deliver(email, code);
      return res.status(200).json({ ok: true });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createRequestCodeHandler();
