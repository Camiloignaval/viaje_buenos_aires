import { applyCors } from '../../lib/cors.js';
import { sendPlatformError } from '../../lib/platformErrors.js';
import { searchPlaces } from '../../lib/platformGeo.js';
import { requireAdmin } from './adminAuth.js';

// GET /api/admin/geocode?q=&city=&country= — coordenadas de un lugar para
// "Revisar recorridos" en Alaia Studio. Un solo resultado (Nominatim vía
// platformGeo, con su caché); Studio espacia las llamadas ≥ 1,1 s.
const MAX_QUERY_LENGTH = 200;

export function createAdminGeocodeHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireAdmin ?? requireAdmin;
  const search = dependencies.searchPlaces ?? searchPlaces;

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', ['GET']);
      return res.status(405).json({ error: 'Método no permitido' });
    }
    const admin = await authorize(req, res);
    if (!admin) return;

    const q = String(req.query?.q ?? '').trim();
    const city = String(req.query?.city ?? '').trim().slice(0, MAX_QUERY_LENGTH);
    const country = String(req.query?.country ?? '').trim().toUpperCase();
    if (q.length < 2 || q.length > MAX_QUERY_LENGTH) {
      return res.status(400).json({ error: 'Indica el lugar a buscar (q).' });
    }
    if (country && !/^[A-Z]{2}$/.test(country)) {
      return res.status(400).json({ error: 'country debe ser un código ISO de dos letras.' });
    }

    try {
      const [place] = await search({ countryCode: country || undefined, cityName: city, query: q, limit: 1 });
      if (!place) return res.status(200).json({ result: null });
      return res.status(200).json({
        result: {
          name: place.name,
          address: place.address,
          ...(place.neighborhood ? { neighborhood: place.neighborhood } : {}),
          coordinates: { lat: place.latitude, lng: place.longitude },
        },
      });
    } catch (error) {
      return sendPlatformError(res, error, { fallbackMessage: 'No se pudo buscar el lugar.' });
    }
  };
}

export default createAdminGeocodeHandler();
