import { applyCors } from '../../../lib/cors.js';
import { requireTripRole } from '../../../lib/platformAuth.js';
import {
  getMediaAssetsCollection,
  getMemoriesCollection,
  getTripStatesCollection,
  toObjectId,
} from '../../../lib/platformMongo.js';
import { sendPlatformError } from '../../../lib/platformErrors.js';
import { getCloudinary } from '../../../lib/alaiaCloudinary.js';
import { destroyUnreferencedTripMedia } from '../../../lib/platformMedia.js';
import {
  clientMemoryToDocument,
  ensureTripSyncIndexes,
  mergeTripSyncState,
  nonSemanticMemoryFilter,
  publicTripSyncState,
} from '../../../lib/platformSync.js';

function readBody(req) {
  return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
}

function tripIdFrom(req) {
  return req.query?.tripId ?? req.query?.id;
}

// POST /api/trips/:tripId/sync — fusión con ORDEN DE SERVIDOR (ver
// src/sync/syncMerge.js): el servidor sella `serverUpdatedAt` en cada versión
// que acepta y solo escribe lo que cambió. Las lápidas (`deletedAt`) borran el
// recuerdo para todos; las de más de 90 días se purgan. Las fotos que ya no
// referencia ningún recuerdo se borran de Cloudinary (best-effort).
export function createTripSyncHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireTripRole ?? requireTripRole;
  const memoriesCollection = dependencies.getMemoriesCollection ?? getMemoriesCollection;
  const tripStatesCollection = dependencies.getTripStatesCollection ?? getTripStatesCollection;
  const mediaAssetsCollection = dependencies.getMediaAssetsCollection ?? getMediaAssetsCollection;
  const cloudinaryClient = dependencies.getCloudinary ?? getCloudinary;
  const destroyMedia = dependencies.destroyUnreferencedTripMedia ?? destroyUnreferencedTripMedia;
  const objectId = dependencies.toObjectId ?? toObjectId;
  const ensureIndexes = dependencies.ensureTripSyncIndexes ?? ensureTripSyncIndexes;
  const sendError = dependencies.sendPlatformError ?? sendPlatformError;
  const now = dependencies.now ?? (() => new Date().toISOString());
  const logger = dependencies.logger ?? console;

  return async function handler(req, res) {
    if (cors(req, res)) return;

    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const tripId = tripIdFrom(req);

    try {
      const context = await authorize(req, res, tripId, ['owner', 'editor']);
      if (!context) return;

      const tripObjectId = objectId(tripId, 'tripId');
      const body = readBody(req);
      const tripStates = await tripStatesCollection();
      const memories = await memoriesCollection();

      await ensureIndexes({ tripStates, memories });

      const updatedAt = now();
      const remoteTripState = await tripStates.findOne({ tripId: tripObjectId });
      const remoteMemories = await memories.find(nonSemanticMemoryFilter({ tripId: tripObjectId })).toArray();
      const merged = mergeTripSyncState({
        incomingChapterStatuses: body.chapterStatuses,
        incomingMemories: body.memories,
        remoteTripState,
        remoteMemories,
        now: updatedAt,
        actor: context.user?.userId ? String(context.user.userId) : null,
      });

      await tripStates.updateOne(
        { tripId: tripObjectId },
        { $set: { tripId: tripObjectId, chapterStatuses: merged.chapterStatuses, updatedAt }, $setOnInsert: { createdAt: updatedAt } },
        { upsert: true },
      );

      // Solo se escribe lo que el servidor aceptó en esta corrida.
      const changedIds = new Set(merged.changedIds);
      await Promise.all(
        merged.memories
          .filter((memory) => changedIds.has(memory.id))
          .map((memory) => {
            const document = clientMemoryToDocument(memory, tripObjectId);
            if (!document) return undefined;
            const { createdAt, ...doc } = document;
            return memories.updateOne(
              nonSemanticMemoryFilter({ tripId: tripObjectId, legacyId: doc.legacyId }),
              { $set: doc, $unset: { dirty: '' }, $setOnInsert: { createdAt } },
              { upsert: true },
            );
          }),
      );

      if (merged.purgedIds.length > 0) {
        await memories.deleteMany(
          nonSemanticMemoryFilter({ tripId: tripObjectId, legacyId: { $in: merged.purgedIds } }),
        );
      }

      // Best-effort: nunca rompe el sync. Reintenta además los pendientes.
      try {
        const mediaAssets = await mediaAssetsCollection();
        await destroyMedia({
          mediaAssets,
          cloudinary: cloudinaryClient(),
          tripId: tripObjectId,
          urls: merged.removedPhotos,
          now: updatedAt,
          logger,
        });
      } catch (error) {
        logger.warn('[trips/sync] limpieza de fotos borradas pendiente:', error?.message ?? error);
      }

      return res.status(200).json(publicTripSyncState(merged));
    } catch (error) {
      return sendError(res, error);
    }
  };
}

export default createTripSyncHandler();
