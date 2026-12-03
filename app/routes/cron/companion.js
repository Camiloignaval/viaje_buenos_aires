import crypto from 'node:crypto';
import { sendPlatformError } from '../../lib/platformErrors.js';
import { runCompanionDispatch } from '../../lib/platformPush.js';

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * GET /api/cron/companion — lo invoca Vercel Cron con
 * `Authorization: Bearer ${CRON_SECRET}`. Sin CRON_SECRET configurado no corre
 * (falla cerrado). La lógica de quién recibe qué y cuándo vive en
 * `runCompanionDispatch` + `companionEngine`.
 */
export function createCompanionCronHandler(dependencies = {}) {
  const env = dependencies.env ?? process.env;
  const run = dependencies.run ?? runCompanionDispatch;
  const clock = dependencies.now ?? (() => new Date());
  const logger = dependencies.logger ?? console;

  return async function handler(req, res) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const secret = String(env.CRON_SECRET ?? '').trim();
    if (!secret) {
      logger.error('[cron] CRON_SECRET no está configurado; el acompañamiento no se ejecuta.');
      return res.status(503).json({ error: 'Cron no configurado.' });
    }
    if (!safeEqual(req.headers?.authorization ?? '', `Bearer ${secret}`)) {
      return res.status(401).json({ error: 'No autorizado.' });
    }

    try {
      const summary = await run({ now: clock() });
      // Solo conteos: nunca contenido privado ni identificadores en los logs.
      logger.info('[cron] acompañamiento', summary);
      return res.status(200).json({ ok: true, summary });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createCompanionCronHandler();
