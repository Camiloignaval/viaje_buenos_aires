import { applyCors } from '../../lib/cors.js';
import { listBaseStories } from '../../lib/platformStories.js';
import { requireAdmin } from '../admin/adminAuth.js';

// Listado del catálogo completo (estático + runtime): solo administración.
export function createBaseStoriesHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireAdmin ?? requireAdmin;
  const list = dependencies.listBaseStories ?? listBaseStories;

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const admin = await authorize(req, res);
    if (!admin) return;

    try {
      return res.status(200).json({ stories: await list() });
    } catch (error) {
      console.error('[stories] No se pudo listar el catálogo.', { error: error?.message ?? 'unknown' });
      return res.status(500).json({ error: 'No se pudo cargar la historia base.' });
    }
  };
}

export default createBaseStoriesHandler();
