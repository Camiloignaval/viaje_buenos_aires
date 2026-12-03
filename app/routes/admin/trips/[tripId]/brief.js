import { applyCors } from '../../../../lib/cors.js';
import { getTripsCollection, getUsersCollection, toObjectId } from '../../../../lib/platformMongo.js';
import { sendPlatformError } from '../../../../lib/platformErrors.js';
import { buildStoryBrief, buildStoryPrompt } from '../../../../lib/storyRequests.js';
import { requireAdmin } from '../../adminAuth.js';

export function createAdminTripBriefHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireAdmin ?? requireAdmin;
  const getTrips = dependencies.getTripsCollection ?? getTripsCollection;
  const getUsers = dependencies.getUsersCollection ?? getUsersCollection;

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ error: 'Método no permitido' });
    }
    const admin = await authorize(req, res);
    if (!admin) return;

    try {
      const trips = await getTrips();
      const trip = await trips.findOne({ _id: toObjectId(req.query?.tripId, 'tripId') });
      if (!trip) return res.status(404).json({ error: 'Viaje no encontrado.' });

      const users = await getUsers();
      const owner = trip.ownerId
        ? await users.findOne({ _id: trip.ownerId }, { projection: { displayName: 1, email: 1 } })
        : null;
      const brief = buildStoryBrief(trip, owner);
      return res.status(200).json({ brief, prompt: buildStoryPrompt(brief) });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createAdminTripBriefHandler();
