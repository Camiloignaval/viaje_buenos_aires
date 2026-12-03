import { applyCors } from '../../lib/cors.js';
import { requireUser } from '../../lib/platformAuth.js';
import { getTripsCollection, toObjectId } from '../../lib/platformMongo.js';
import { getPlatformConfig } from '../../lib/platformConfig.js';
import { getBaseStory } from '../../lib/platformStories.js';

function storyIdFrom(req) {
  return req.query?.storyId ?? req.query?.id;
}

// Lectura por id de catálogo. Exige pertenencia: el usuario debe ser miembro de
// algún viaje cuyo baseStoryId sea este id (o estar en ADMIN_EMAILS). Si no, 404
// (no se revela si la historia existe). La vía canónica es /api/trips/:tripId/story.
export function createStoryByIdHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authenticate = dependencies.requireUser ?? requireUser;
  const getTrips = dependencies.getTripsCollection ?? getTripsCollection;
  const resolveStory = dependencies.getBaseStory ?? getBaseStory;
  const config = dependencies.config ?? (() => getPlatformConfig());

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const user = await authenticate(req, res);
    if (!user) return;

    const storyId = storyIdFrom(req);
    const notFound = () => res.status(404).json({ error: 'Story base no encontrada.' });
    if (typeof storyId !== 'string' || !storyId.trim()) return notFound();

    try {
      const isAdmin = (config().admin?.emails ?? []).includes(String(user.email ?? '').toLowerCase());
      if (!isAdmin) {
        const trips = await getTrips();
        const membership = await trips.findOne(
          { baseStoryId: storyId, 'members.userId': toObjectId(user.userId, 'userId') },
          { projection: { _id: 1 } },
        );
        if (!membership) return notFound();
      }

      const story = await resolveStory(storyId);
      if (!story) return notFound();
      return res.status(200).json({ story });
    } catch (error) {
      console.error('[stories] No se pudo cargar la historia.', { error: error?.message ?? 'unknown' });
      return res.status(500).json({ error: 'No se pudo cargar la historia base.' });
    }
  };
}

export default createStoryByIdHandler();
