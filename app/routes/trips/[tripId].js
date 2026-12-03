import { applyCors } from '../../lib/cors.js';
import { requireTripMember, requireTripRole } from '../../lib/platformAuth.js';
import { getTripsCollection, toObjectId } from '../../lib/platformMongo.js';
import { sendPlatformError } from '../../lib/platformErrors.js';
import { normalizeTripPatch, publicTripDetail, tripPatchUpdate } from '../../lib/platformTrips.js';

function readBody(req) {
  return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
}

function tripIdFrom(req) {
  return req.query?.tripId ?? req.query?.id;
}

export function createTripHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorizeMember = dependencies.requireTripMember ?? requireTripMember;
  const authorizeRole = dependencies.requireTripRole ?? requireTripRole;
  const getTrips = dependencies.getTripsCollection ?? getTripsCollection;
  const clock = dependencies.now ?? (() => new Date());

  return async function handler(req, res) {
    if (cors(req, res)) return;

    const tripId = tripIdFrom(req);

    try {
      if (req.method === 'GET') {
        const context = await authorizeMember(req, res, tripId);
        if (!context) return;
        return res.status(200).json({ trip: publicTripDetail(context.trip, context.user.userId) });
      }

      if (req.method === 'PATCH') {
        // Solo el owner edita. Las reglas (qué campos, cupo, fechas, historia
        // que necesita ajuste) viven en normalizeTripPatch.
        const context = await authorizeRole(req, res, tripId, ['owner']);
        if (!context) return;

        const now = clock().toISOString();
        const patch = normalizeTripPatch(readBody(req), { currentTrip: context.trip, now });
        const trips = await getTrips();
        const tripObjectId = toObjectId(tripId, 'tripId');

        await trips.updateOne({ _id: tripObjectId }, tripPatchUpdate(patch, { now }));

        const updated = await trips.findOne({ _id: tripObjectId });
        return res.status(200).json({ trip: publicTripDetail(updated, context.user.userId) });
      }

      res.setHeader('Allow', ['GET', 'PATCH']);
      return res.status(405).json({ error: 'Método no permitido' });
    } catch (error) {
      return sendPlatformError(res, error);
    }
  };
}

export default createTripHandler();
