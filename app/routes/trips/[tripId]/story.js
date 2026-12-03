import { applyCors } from '../../../lib/cors.js';
import { requireTripMember } from '../../../lib/platformAuth.js';
import { getBaseStory } from '../../../lib/platformStories.js';

// Historia resuelta del viaje. Solo para miembros: el acceso al contenido se
// decide por pertenencia al viaje, nunca por conocer un id de catálogo.
export function createTripStoryHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorizeTrip = dependencies.requireTripMember ?? requireTripMember;
  const resolveStory = dependencies.getBaseStory ?? getBaseStory;

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    let context;
    try {
      context = await authorizeTrip(req, res, req.query?.tripId);
    } catch (error) {
      return res.status(400).json({ error: error?.message ?? 'Solicitud inválida.' });
    }
    if (!context) return;

    const baseStoryId = context.trip?.baseStoryId;
    if (!baseStoryId) return res.status(404).json({ error: 'La historia de este viaje todavía no está lista.' });

    try {
      const story = await resolveStory(baseStoryId);
      if (!story) return res.status(404).json({ error: 'La historia de este viaje todavía no está lista.' });
      return res.status(200).json({ story });
    } catch (error) {
      console.error('[trips] No se pudo cargar la historia del viaje.', { error: error?.message ?? 'unknown' });
      return res.status(500).json({ error: 'No se pudo cargar la historia.' });
    }
  };
}

export default createTripStoryHandler();
