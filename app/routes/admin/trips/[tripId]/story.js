import { applyCors } from '../../../../lib/cors.js';
import { getTripsCollection, getUsersCollection, toObjectId } from '../../../../lib/platformMongo.js';
import { sendPlatformError } from '../../../../lib/platformErrors.js';
import { STORY_STATUSES } from '../../../../lib/platformTrips.js';
import {
  runtimeStoryPackageIdForTrip,
  upsertRuntimeStory,
} from '../../../../lib/platformStories.js';
import { notifyTripStoryReady } from '../../../../lib/notifications/notificationService.js';
import { loadStoryPackage, StoryPackageValidationError } from '../../../../src/story/storyPackage/storyPackage.js';
import { storyRouteWarnings, tripStartPoint } from '../../../../src/story/route/routePlanner.js';
import { requireAdmin } from '../../adminAuth.js';

/**
 * Avisos de recorrido (capítulos que se caminarían bastante menos reordenados).
 * Informativos: nunca bloquean ni hacen fallar la publicación.
 */
export function publishRouteWarnings(storyPackage, trip) {
  try {
    return storyRouteWarnings(storyPackage, { start: tripStartPoint(trip) });
  } catch (error) {
    console.error('[admin] No se pudieron analizar los recorridos.', { error: error?.message ?? 'unknown' });
    return [];
  }
}

function readBody(req) {
  return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
}

function fold(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Compatibilidad paquete ↔ viaje: identidad, fechas exactas y destino. Devuelve
 * una lista de problemas en el mismo formato que el validador del contrato.
 */
export function storyTripCompatibilityIssues(storyPackage, trip) {
  const issues = [];
  const tripId = String(trip._id);
  const expectedStoryId = runtimeStoryPackageIdForTrip(tripId);
  if (storyPackage.storyId !== expectedStoryId) {
    issues.push(`storyId: debe ser "${expectedStoryId}" (llegó "${storyPackage.storyId}").`);
  }

  const start = trip.startDateTime?.slice(0, 10);
  const end = trip.endDateTime?.slice(0, 10);
  const dates = storyPackage.metadata?.travelDates ?? {};
  if (dates.start !== start || dates.end !== end) {
    issues.push(`metadata.travelDates: deben ser ${start} → ${end} (llegó ${dates.start} → ${dates.end}).`);
  }

  const destination = trip.destination;
  const countryCode = storyPackage.metadata?.destinationCountryCode;
  if (countryCode && String(countryCode).toUpperCase() !== destination.countryCode) {
    issues.push(`metadata.destinationCountryCode: debe ser ${destination.countryCode} (llegó ${countryCode}).`);
  }
  const city = fold(destination.cityName);
  const declared = fold(storyPackage.metadata?.destination);
  if (!declared || !(declared.includes(city) || city.includes(declared))) {
    issues.push(`metadata.destination: debe corresponder a ${destination.cityName} (llegó "${storyPackage.metadata?.destination ?? ''}").`);
  }
  return issues;
}

function parseStoryPackage(body) {
  const raw = body?.storyPackage;
  if (typeof raw === 'string') return JSON.parse(raw);
  return raw;
}

export function createAdminTripStoryHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireAdmin ?? requireAdmin;
  const getTrips = dependencies.getTripsCollection ?? getTripsCollection;
  const getUsers = dependencies.getUsersCollection ?? getUsersCollection;
  const publish = dependencies.upsertRuntimeStory ?? upsertRuntimeStory;
  const notifyReady = dependencies.notifyTripStoryReady ?? notifyTripStoryReady;
  const clock = dependencies.now ?? (() => new Date().toISOString());

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }
    const admin = await authorize(req, res);
    if (!admin) return;

    let storyPackage;
    try {
      storyPackage = parseStoryPackage(readBody(req));
    } catch {
      return res.status(400).json({ error: 'El JSON no es válido.' });
    }
    if (!storyPackage || typeof storyPackage !== 'object') {
      return res.status(400).json({ error: 'Falta storyPackage en el body.' });
    }

    try {
      const tripObjectId = toObjectId(req.query?.tripId, 'tripId');
      const trips = await getTrips();
      const trip = await trips.findOne({ _id: tripObjectId });
      if (!trip) return res.status(404).json({ error: 'Viaje no encontrado.' });
      if (!trip.destination || typeof trip.destination !== 'object' || !trip.startDateTime || !trip.endDateTime) {
        return res.status(409).json({ error: 'Este viaje no tiene destino y fechas estructurados; no admite historias a medida.' });
      }

      try {
        loadStoryPackage(storyPackage);
      } catch (error) {
        if (!(error instanceof StoryPackageValidationError)) throw error;
        return res.status(422).json({ error: 'El Story Package no cumple el contrato.', issues: error.issues });
      }
      const compatibilityIssues = storyTripCompatibilityIssues(storyPackage, trip);
      if (compatibilityIssues.length) {
        return res.status(422).json({ error: 'El Story Package no es compatible con este viaje.', issues: compatibilityIssues });
      }

      const now = clock();
      const catalogId = await publish({ trip, storyPackage, now });
      await trips.updateOne(
        { _id: tripObjectId },
        {
          $set: {
            baseStoryId: catalogId,
            storyStatus: STORY_STATUSES.ready,
            storyReadyAt: now,
            updatedAt: now,
          },
        },
      );

      let notifications = { success: false };
      try {
        const memberIds = (trip.members ?? []).map((member) => member.userId);
        const users = await getUsers();
        const members = memberIds.length
          ? await users.find({ _id: { $in: memberIds } }, { projection: { email: 1, displayName: 1 } }).toArray()
          : [];
        const recipients = members.map((user) => ({ userId: String(user._id), email: user.email, displayName: user.displayName }));
        notifications = await notifyReady({ trip: { ...trip, baseStoryId: catalogId }, recipients });
      } catch (error) {
        console.error('[admin] No se pudo avisar que la historia está lista.', {
          tripId: String(trip._id),
          error: error?.message ?? 'unknown',
        });
      }

      return res.status(200).json({
        trip: { id: String(trip._id), baseStoryId: catalogId, storyStatus: STORY_STATUSES.ready, storyReadyAt: now },
        catalogId,
        notifications: { success: Boolean(notifications.success) },
        routeWarnings: publishRouteWarnings(storyPackage, trip),
      });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createAdminTripStoryHandler();
