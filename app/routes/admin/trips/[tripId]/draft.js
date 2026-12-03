// GET /api/admin/trips/:tripId/draft — estado del borrador generado con IA
// (Studio lo consulta cada pocos segundos mientras se genera). Responde
// `{ draft, ai: { available, error } }`; `draft` es null si nunca se generó.
// Un borrador `generating` cuyo plazo venció se informa como `failed`.

import { applyCors } from '../../../../lib/cors.js';
import { getPlatformCollection, toObjectId } from '../../../../lib/platformMongo.js';
import { sendPlatformError } from '../../../../lib/platformErrors.js';
import { getPlatformConfig } from '../../../../lib/platformConfig.js';
import {
  STORY_DRAFTS_COLLECTION,
  aiGenerationAvailability,
  publicDraft,
} from '../../../../lib/storyGeneration.js';
import { requireAdmin } from '../../adminAuth.js';

export function createAdminTripDraftHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireAdmin ?? requireAdmin;
  const readConfig = dependencies.getConfig ?? getPlatformConfig;
  const getDrafts = dependencies.getDraftsCollection ?? (() => getPlatformCollection(STORY_DRAFTS_COLLECTION));
  const clock = dependencies.now ?? (() => Date.now());

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ error: 'Método no permitido' });
    }
    const admin = await authorize(req, res);
    if (!admin) return;

    const availability = aiGenerationAvailability(readConfig());
    try {
      const tripObjectId = toObjectId(req.query?.tripId, 'tripId');
      const drafts = await getDrafts();
      const draft = await drafts.findOne({ tripId: tripObjectId }, { projection: { lastOutput: 0 } });
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        draft: publicDraft(draft, clock()),
        ai: { available: availability.available, error: availability.error },
      });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createAdminTripDraftHandler();
