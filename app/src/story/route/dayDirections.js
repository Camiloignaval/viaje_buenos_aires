// Enlace "Ver el recorrido del día": direcciones de Google Maps con las paradas
// del capítulo en su orden. Usa coordenadas cuando existen y, si no, el nombre
// del lugar + la ciudad. Función pura (sin DOM).

import { activityCoordinates, haversineKm, normalizeCoordinates, placesIndex } from './routePlanner.js';

export const WALKING_LIMIT_KM = 6;
const MAPS_DIRECTIONS = 'https://www.google.com/maps/dir/?api=1';

function fold(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function withCity(name, city) {
  const label = String(name ?? '').trim();
  if (!label) return '';
  if (!city || fold(label).includes(fold(city))) return label;
  return `${label}, ${city}`;
}

function formatPoint(point) {
  return `${point.lat.toFixed(6).replace(/\.?0+$/, '')},${point.lng.toFixed(6).replace(/\.?0+$/, '')}`;
}

// Llegadas y traslados (aeropuerto, check-in) no son parte del paseo del día.
const LOGISTICS = /log[ií]stica|llegada|traslado|aeropuerto|terminal/i;

/** Paradas localizables del día, en orden: `{ id, query, point }`. */
export function dayStops(chapter, storyPackage) {
  const places = placesIndex(storyPackage);
  const city = storyPackage?.metadata?.destination;
  const stops = [];
  for (const activity of chapter?.activities ?? []) {
    if (LOGISTICS.test(activity.category ?? '')) continue;
    const point = activityCoordinates(activity, places);
    const place = activity.relatedPlaceId ? places.get(activity.relatedPlaceId) : null;
    const name = activity.location?.name ?? place?.location?.name ?? place?.name;
    if (point) stops.push({ id: activity.id, query: formatPoint(point), point });
    else if (name) stops.push({ id: activity.id, query: withCity(name, city), point: null });
  }
  return stops;
}

/** Origen del día: el alojamiento declarado en la historia, si se conoce. */
export function storyAccommodationOrigin(storyPackage) {
  const stay = storyPackage?.metadata?.accommodation;
  if (!stay || typeof stay !== 'object') return null;
  const point = normalizeCoordinates(stay.coordinates);
  if (point) return { query: formatPoint(point), point };
  const name = withCity(stay.name, storyPackage?.metadata?.destination);
  return name ? { query: name, point: null } : null;
}

function knownKm(points) {
  let total = 0;
  let previous = null;
  for (const point of points) {
    if (!point) continue;
    if (previous) total += haversineKm(previous, point);
    previous = point;
  }
  return total;
}

/**
 * URL de direcciones de Google Maps para un capítulo diario, o null si el día no
 * tiene al menos dos paradas localizables (o es el capítulo especial).
 */
export function buildDayDirectionsUrl(chapter, storyPackage) {
  if (!chapter || chapter.kind || chapter.breaksNarrativeRules) return null;
  const stops = dayStops(chapter, storyPackage);
  if (stops.length < 2) return null;

  const accommodation = storyAccommodationOrigin(storyPackage);
  const origin = accommodation ?? stops[0];
  const destination = stops[stops.length - 1];
  const waypoints = stops.slice(accommodation ? 0 : 1, -1);
  const km = knownKm([origin.point, ...stops.map((stop) => stop.point)]);
  const travelmode = km <= WALKING_LIMIT_KM ? 'walking' : 'transit';

  const params = new URLSearchParams({ origin: origin.query, destination: destination.query, travelmode });
  if (waypoints.length) params.set('waypoints', waypoints.map((stop) => stop.query).join('|'));
  return `${MAPS_DIRECTIONS}&${params.toString()}`;
}
