import { applyCors } from '../../lib/cors.js';
import { getTripsCollection } from '../../lib/platformMongo.js';
import { sendPlatformError } from '../../lib/platformErrors.js';
import { STORY_STATUSES, storyStatusFor } from '../../lib/platformTrips.js';
import { requireAdmin } from './adminAuth.js';

const MAX_RESULTS = 100;

// Los viajes legacy sin `storyStatus` se derivan de baseStoryId (null/ausente ⇒ requested).
export function storyStatusFilter(storyStatus) {
  if (storyStatus === STORY_STATUSES.requested) {
    return { $or: [{ storyStatus: STORY_STATUSES.requested }, { storyStatus: { $exists: false }, baseStoryId: null }] };
  }
  if (storyStatus === STORY_STATUSES.ready) {
    return {
      $or: [{ storyStatus: STORY_STATUSES.ready }, { storyStatus: { $exists: false }, baseStoryId: { $nin: [null, ''] } }],
    };
  }
  // Viajes cuya historia publicada quedó desalineada tras editar las fechas.
  if (storyStatus === 'needs-update') {
    return { storyStatus: 'needs-update' };
  }
  return {};
}

export function adminTripSummary(trip) {
  const destination = trip.destination && typeof trip.destination === 'object' ? trip.destination : null;
  return {
    id: String(trip._id),
    title: trip.title,
    destination: destination ? [destination.cityName, destination.countryName].filter(Boolean).join(', ') : trip.destination ?? '',
    startDateTime: trip.startDateTime ?? null,
    endDateTime: trip.endDateTime ?? null,
    storyStatus: storyStatusFor(trip),
    baseStoryId: trip.baseStoryId ?? null,
    storyRequestedAt: trip.storyRequestedAt ?? null,
    createdAt: trip.createdAt ?? null,
  };
}

export function createAdminTripsHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireAdmin ?? requireAdmin;
  const getTrips = dependencies.getTripsCollection ?? getTripsCollection;

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ error: 'Método no permitido' });
    }
    const admin = await authorize(req, res);
    if (!admin) return;

    const storyStatus = req.query?.storyStatus;
    if (storyStatus != null && !Object.values(STORY_STATUSES).includes(storyStatus)) {
      return res.status(400).json({ error: 'storyStatus inválido.' });
    }

    try {
      const trips = await getTrips();
      const docs = await trips
        .find(storyStatusFilter(storyStatus))
        .sort({ createdAt: -1 })
        .limit(MAX_RESULTS)
        .toArray();
      return res.status(200).json({ trips: docs.map(adminTripSummary) });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createAdminTripsHandler();
