import { applyCors } from '../lib/cors.js';
import { requireUser } from '../lib/platformAuth.js';
import { getTripsCollection, getUsersCollection, toObjectId } from '../lib/platformMongo.js';
import { sendPlatformError } from '../lib/platformErrors.js';
import { createTripDocument, publicTripSummary } from '../lib/platformTrips.js';
import { notifyTripStoryRequested } from '../lib/notifications/notificationService.js';

function readBody(req) {
  return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
}

// La asociación Trip → Story nunca la decide el viajero: se ignora cualquier
// baseStoryId del body. Solo el bootstrap interno y /api/admin/** la asignan.
function travelerTripInput(body) {
  const { baseStoryId: _ignored, storyStatus: _alsoIgnored, ...input } = body ?? {};
  return input;
}

// Aviso al admin para preparar la historia. Nunca rompe la creación del viaje.
async function requestStory({ trip, userObjectId, getUsers, notify }) {
  try {
    const users = await getUsers();
    const owner = await users.findOne({ _id: userObjectId }, { projection: { displayName: 1, email: 1 } });
    return await notify({ trip, owner });
  } catch (error) {
    console.error('[trips] No se pudo notificar la solicitud de historia.', {
      tripId: String(trip._id),
      error: error?.message ?? 'unknown',
    });
    return { success: false };
  }
}

export function createTripsHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authenticate = dependencies.requireUser ?? requireUser;
  const getTrips = dependencies.getTripsCollection ?? getTripsCollection;
  const getUsers = dependencies.getUsersCollection ?? getUsersCollection;
  const notify = dependencies.notifyTripStoryRequested ?? notifyTripStoryRequested;

  return async function handler(req, res) {
    if (cors(req, res)) return;

    const user = await authenticate(req, res);
    if (!user) return;

    try {
      const trips = await getTrips();
      const userObjectId = toObjectId(user.userId, 'userId');

      if (req.method === 'GET') {
        const docs = await trips.find({ 'members.userId': userObjectId }).sort({ updatedAt: -1 }).toArray();
        return res.status(200).json({ trips: docs.map((trip) => publicTripSummary(trip, userObjectId)) });
      }

      if (req.method === 'POST') {
        const doc = createTripDocument(travelerTripInput(readBody(req)), user.userId);
        const result = await trips.insertOne(doc);
        const trip = { ...doc, _id: result.insertedId };
        // Se espera (como en /api/feedback) para que el serverless no corte el
        // envío; cualquier error queda contenido dentro de requestStory.
        await requestStory({ trip, userObjectId, getUsers, notify });
        return res.status(201).json({ trip: publicTripSummary(trip, userObjectId) });
      }

      res.setHeader('Allow', ['GET', 'POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createTripsHandler();
