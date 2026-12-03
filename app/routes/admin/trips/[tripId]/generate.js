// POST /api/admin/trips/:tripId/generate — genera con Claude un BORRADOR del
// Story Package (colección storyDrafts). Nunca publica: el admin lo revisa en
// Studio y publica con POST /api/admin/trips/:tripId/story.
//
// Body: { step?: 'start' | 'repair' }.
//  - start: crea/reinicia el borrador (409 si hay otro en curso) y ejecuta la
//    generación; si el JSON no valida y queda tiempo, hace la ronda de reparación.
//  - repair: continúa un borrador `repair-pending` (cuando no alcanzó el tiempo).
// El cliente no necesita esperar esta respuesta: GET .../draft informa el estado.

import { applyCors } from '../../../../lib/cors.js';
import {
  getPlatformCollection,
  getTripsCollection,
  getUsersCollection,
  toObjectId,
} from '../../../../lib/platformMongo.js';
import { sendPlatformError } from '../../../../lib/platformErrors.js';
import { buildStoryBrief, buildStoryPrompt } from '../../../../lib/storyRequests.js';
import {
  DRAFT_PHASES,
  DRAFT_STATUSES,
  STORY_DRAFTS_COLLECTION,
  aiGenerationAvailability,
  createAnthropicClient,
  draftLeaseUntil,
  isDraftStale,
  publicDraft,
  resolveAiSettings,
  runGenerationStep,
} from '../../../../lib/storyGeneration.js';
import { getPlatformConfig } from '../../../../lib/platformConfig.js';
import { requireAdmin } from '../../adminAuth.js';
import { storyTripCompatibilityIssues } from './story.js';

function readBody(req) {
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body || '{}');
    } catch {
      return {};
    }
  }
  return req.body ?? {};
}

export function createAdminTripGenerateHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireAdmin ?? requireAdmin;
  const readConfig = dependencies.getConfig ?? getPlatformConfig;
  const getTrips = dependencies.getTripsCollection ?? getTripsCollection;
  const getUsers = dependencies.getUsersCollection ?? getUsersCollection;
  const getDrafts = dependencies.getDraftsCollection ?? (() => getPlatformCollection(STORY_DRAFTS_COLLECTION));
  const makeClient = dependencies.createClient ?? createAnthropicClient;
  const clock = dependencies.now ?? (() => Date.now());

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }
    const admin = await authorize(req, res);
    if (!admin) return;

    const config = readConfig();
    const availability = aiGenerationAvailability(config);
    if (!availability.available) return res.status(availability.status).json({ error: availability.error });

    const step = readBody(req).step === 'repair' ? 'repair' : 'start';

    try {
      const tripObjectId = toObjectId(req.query?.tripId, 'tripId');
      const trips = await getTrips();
      const trip = await trips.findOne({ _id: tripObjectId });
      if (!trip) return res.status(404).json({ error: 'Viaje no encontrado.' });
      if (!trip.destination || typeof trip.destination !== 'object' || !trip.startDateTime || !trip.endDateTime) {
        return res.status(409).json({ error: 'Este viaje no tiene destino y fechas estructurados; no admite historias a medida.' });
      }

      const settings = resolveAiSettings(config);
      const drafts = await getDrafts();
      const existing = await drafts.findOne({ tripId: tripObjectId });
      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();
      const inFlight = existing?.status === DRAFT_STATUSES.generating && !isDraftStale(existing, nowMs);

      let draft;
      if (step === 'repair') {
        if (!inFlight || existing.phase !== DRAFT_PHASES.repairPending) {
          return res.status(409).json({ error: 'No hay una corrección pendiente para este borrador.' });
        }
        const claim = await drafts.updateOne(
          { _id: existing._id, phase: DRAFT_PHASES.repairPending },
          { $set: { phase: DRAFT_PHASES.repair, leaseUntil: draftLeaseUntil(nowMs, settings), updatedAt: nowIso } },
        );
        if (claim.modifiedCount === 0) return res.status(409).json({ error: 'La corrección ya está en curso.' });
        draft = { ...existing, phase: DRAFT_PHASES.repairPending };
      } else {
        if (inFlight) return res.status(409).json({ error: 'Ya hay una generación en curso para este viaje.', draft: publicDraft(existing, nowMs) });
        const fresh = {
          tripId: tripObjectId,
          status: DRAFT_STATUSES.generating,
          phase: DRAFT_PHASES.initial,
          storyPackage: null,
          issues: [],
          error: null,
          lastOutput: null,
          model: settings.model,
          usage: null,
          leaseUntil: draftLeaseUntil(nowMs, settings),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        if (existing) {
          // Solo se reinicia si sigue sin generación activa (evita dos en paralelo).
          const claim = await drafts.updateOne(
            { _id: existing._id, updatedAt: existing.updatedAt },
            { $set: fresh },
          );
          if (claim.modifiedCount === 0) return res.status(409).json({ error: 'Ya hay una generación en curso para este viaje.' });
          draft = { ...fresh, _id: existing._id };
        } else {
          const inserted = await drafts.insertOne(fresh);
          draft = { ...fresh, _id: inserted.insertedId };
        }
      }

      const users = await getUsers();
      const owner = trip.ownerId
        ? await users.findOne({ _id: trip.ownerId }, { projection: { displayName: 1, email: 1 } })
        : null;
      const prompt = buildStoryPrompt(buildStoryBrief(trip, owner));

      const result = await runGenerationStep({
        draft,
        prompt,
        settings,
        client: makeClient({ timeoutMs: settings.timeBudgetMs }),
        extraIssues: (storyPackage) => storyTripCompatibilityIssues(storyPackage, trip),
        save: (update) => drafts.updateOne({ _id: draft._id }, { $set: update }),
        now: clock,
      });

      const view = publicDraft({ ...draft, ...result }, clock());
      const next = result.phase === DRAFT_PHASES.repairPending ? 'repair' : null;
      return res.status(next ? 202 : 200).json({ draft: view, next });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createAdminTripGenerateHandler();
