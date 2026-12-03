// Recorridos del día: distancias y orden sugerido de las actividades de un
// capítulo. Funciones puras (sin red, sin DOM): las usan Studio, el endpoint de
// publicación y la app. Las coordenadas viven en `activity.location.coordinates`
// = { lat, lng } o en el Place del placesCatalog al que apunta `relatedPlaceId`.

const EARTH_RADIUS_KM = 6371.0088;
const EXACT_PERMUTATION_LIMIT = 7;

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

function round(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Normaliza `{ lat, lng }` (también acepta latitude/longitude). Null si no es válido. */
export function normalizeCoordinates(value) {
  if (!value || typeof value !== 'object') return null;
  const lat = Number(value.lat ?? value.latitude);
  const lng = Number(value.lng ?? value.lon ?? value.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/** Distancia en km sobre la esfera entre dos puntos `{ lat, lng }`. */
export function haversineKm(a, b) {
  const from = normalizeCoordinates(a);
  const to = normalizeCoordinates(b);
  if (!from || !to) return Number.NaN;
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Índice id → Place de todo el placesCatalog (cualquier categoría). */
export function placesIndex(storyPackage) {
  const index = new Map();
  const catalog = storyPackage?.placesCatalog;
  if (!catalog || typeof catalog !== 'object') return index;
  for (const list of Object.values(catalog)) {
    if (!Array.isArray(list)) continue;
    for (const place of list) if (place?.id) index.set(place.id, place);
  }
  return index;
}

/** Coordenadas de una actividad: las propias o las de su Place relacionado. */
export function activityCoordinates(activity, places = new Map()) {
  const own = normalizeCoordinates(activity?.location?.coordinates);
  if (own) return own;
  const place = activity?.relatedPlaceId ? places.get(activity.relatedPlaceId) : null;
  return normalizeCoordinates(place?.location?.coordinates);
}

const REQUIRED_RESERVATION = /(necesari|obligatori|requerid|imprescindible|indispensable|required|mandatory|con hora)/i;
const NEGATED_RESERVATION = /^\s*(no\b|sin\b|not\b)|no (suele|es|hace)/i;

/**
 * Una actividad está fija si su hora no se puede mover: `fixedTime: true`, o una
 * reserva marcada como necesaria (`practical.reservation` true / "Necesaria…").
 * "Recomendada" o "No suele ser necesaria" no la fijan.
 */
export function isFixedActivity(activity) {
  if (activity?.fixedTime === true) return true;
  const reservation = activity?.practical?.reservation;
  if (reservation === true) return true;
  if (typeof reservation === 'string') {
    return REQUIRED_RESERVATION.test(reservation) && !NEGATED_RESERVATION.test(reservation);
  }
  return false;
}

// Momentos cuya hora tiene sentido propio aunque no esté reservada: comidas,
// noche, llegadas/traslados y la luz (atardecer, amanecer). Reordenarlos por
// distancia dejaría un "Atardecer" a las diez de la mañana.
const TIME_BOUND_CATEGORY = /gastronom|comida|almuerzo|cena|desayuno|noche|llegada|traslado|log[ií]stica/i;
const TIME_BOUND_MOMENT = /atardecer|amanecer|puesta de sol|anochecer|sunset|sunrise/i;

/**
 * Ancla del recorrido: no se mueve al optimizar. Incluye las fijas y las que
 * dependen de la hora del día por su naturaleza (comidas, noche, luz).
 */
export function isAnchoredActivity(activity) {
  if (isFixedActivity(activity)) return true;
  if (TIME_BOUND_CATEGORY.test(activity?.category ?? '')) return true;
  return TIME_BOUND_MOMENT.test(`${activity?.title ?? ''} ${activity?.moment ?? ''}`);
}

function pathKm(points) {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) total += haversineKm(points[index - 1], points[index]);
  return total;
}

/**
 * Km del recorrido del día: (start) → actividades con coordenadas en su orden →
 * (end). Las actividades sin coordenadas no suman ni cortan el trayecto.
 */
export function dayRouteKm(activities, { start, end, places } = {}) {
  const index = places ?? new Map();
  const points = [];
  const from = normalizeCoordinates(start);
  if (from) points.push(from);
  for (const activity of activities ?? []) {
    const point = activityCoordinates(activity, index);
    if (point) points.push(point);
  }
  const to = normalizeCoordinates(end);
  if (to) points.push(to);
  return round(pathKm(points));
}

function* permutations(items) {
  if (items.length <= 1) {
    yield items.slice();
    return;
  }
  for (let index = 0; index < items.length; index += 1) {
    const rest = [...items.slice(0, index), ...items.slice(index + 1)];
    for (const tail of permutations(rest)) yield [items[index], ...tail];
  }
}

function segmentCost(order, points, left, right) {
  const path = [];
  if (left) path.push(left);
  for (const index of order) path.push(points[index]);
  if (right) path.push(right);
  return pathKm(path);
}

function exactOrder(indices, points, left, right) {
  let best = indices;
  let bestCost = segmentCost(indices, points, left, right);
  for (const candidate of permutations(indices)) {
    const cost = segmentCost(candidate, points, left, right);
    if (cost < bestCost - 1e-9) {
      best = candidate;
      bestCost = cost;
    }
  }
  return best;
}

function heuristicOrder(indices, points, left, right) {
  // Vecino más cercano desde el borde izquierdo (o el primero) + 2-opt.
  const remaining = new Set(indices);
  const order = [];
  let cursor = left ?? points[indices[0]];
  while (remaining.size) {
    let nearest = null;
    let nearestKm = Infinity;
    for (const index of remaining) {
      const km = haversineKm(cursor, points[index]);
      if (km < nearestKm) {
        nearest = index;
        nearestKm = km;
      }
    }
    order.push(nearest);
    remaining.delete(nearest);
    cursor = points[nearest];
  }
  let improved = true;
  let bestCost = segmentCost(order, points, left, right);
  while (improved) {
    improved = false;
    for (let i = 0; i < order.length - 1; i += 1) {
      for (let j = i + 1; j < order.length; j += 1) {
        const candidate = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        const cost = segmentCost(candidate, points, left, right);
        if (cost < bestCost - 1e-9) {
          order.splice(0, order.length, ...candidate);
          bestCost = cost;
          improved = true;
        }
      }
    }
  }
  // Nunca devolver algo peor que el orden original del segmento.
  return bestCost <= segmentCost(indices, points, left, right) ? order : indices;
}

/**
 * Orden sugerido para minimizar lo caminado. Quedan en su lugar las actividades
 * ancladas (fijas, comidas, noche, atardecer: ver isAnchoredActivity) y las que
 * no tienen coordenadas; las demás se reordenan solo dentro de
 * los tramos entre esas anclas. Devuelve `{ order, beforeKm, afterKm, changed }`
 * con `order` = ids de actividad en el nuevo orden.
 */
export function optimizeDayOrder(activities, { start, end, places } = {}) {
  const list = Array.isArray(activities) ? activities : [];
  const index = places ?? new Map();
  const points = list.map((activity) => activityCoordinates(activity, index));
  const movable = list.map((activity, position) => Boolean(points[position]) && !isAnchoredActivity(activity));
  const startPoint = normalizeCoordinates(start);
  const endPoint = normalizeCoordinates(end);
  const result = list.map((_, position) => position);

  let position = 0;
  while (position < list.length) {
    if (!movable[position]) {
      position += 1;
      continue;
    }
    const segment = [];
    while (position < list.length && movable[position]) segment.push(position++);
    if (segment.length < 2) continue;

    let left = startPoint;
    for (let back = segment[0] - 1; back >= 0; back -= 1) {
      if (points[back]) {
        left = points[back];
        break;
      }
    }
    let right = endPoint;
    for (let forward = position; forward < list.length; forward += 1) {
      if (points[forward]) {
        right = points[forward];
        break;
      }
    }
    const ordered = segment.length <= EXACT_PERMUTATION_LIMIT
      ? exactOrder(segment, points, left, right)
      : heuristicOrder(segment, points, left, right);
    segment.forEach((slot, offset) => {
      result[slot] = ordered[offset];
    });
  }

  const reordered = result.map((original) => list[original]);
  const beforeKm = dayRouteKm(list, { start, end, places: index });
  const afterKm = dayRouteKm(reordered, { start, end, places: index });
  return {
    order: reordered.map((activity) => activity.id),
    beforeKm,
    afterKm,
    changed: result.some((original, slot) => original !== slot),
  };
}

const TIME_PATTERN = /(\d{1,2})[:.h](\d{2})/;

function minutesOf(timeWindow) {
  const match = typeof timeWindow === 'string' ? TIME_PATTERN.exec(timeWindow) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/**
 * Reordena las actividades de un capítulo según `order` (ids). Las fijas no
 * pueden moverse; las ancladas conservan su hora; las horas (`timeWindow`) del resto se reparten en orden cronológico
 * sobre la nueva secuencia. Si una actividad cambia de predecesora, su
 * `practical.howToGetThere` deja de ser cierto y se quita. Devuelve un capítulo nuevo.
 */
export function applyDayOrder(chapter, order) {
  const activities = Array.isArray(chapter?.activities) ? chapter.activities : [];
  const byId = new Map(activities.map((activity) => [activity.id, activity]));
  if (!Array.isArray(order) || order.length !== activities.length || order.some((id) => !byId.has(id)) || new Set(order).size !== order.length) {
    throw new Error('El orden sugerido no coincide con las actividades del capítulo.');
  }
  const reordered = order.map((id) => byId.get(id));
  for (let slot = 0; slot < activities.length; slot += 1) {
    if (isFixedActivity(activities[slot]) && reordered[slot] !== activities[slot]) {
      throw new Error(`La actividad fija "${activities[slot].id}" no puede cambiar de lugar.`);
    }
  }

  // Las anclas (fijas, comidas, noche, atardecer) conservan su hora.
  const freeSlots = reordered.map((activity, slot) => (isAnchoredActivity(activity) ? -1 : slot)).filter((slot) => slot >= 0);
  const times = freeSlots.map((slot) => activities[slot].timeWindow);
  const sortable = times.every((time) => minutesOf(time) !== null);
  const assigned = sortable ? [...times].sort((a, b) => minutesOf(a) - minutesOf(b)) : times;
  const previousIdOf = new Map(activities.map((activity, slot) => [activity.id, activities[slot - 1]?.id ?? null]));

  const next = reordered.map((activity, slot) => {
    const copy = { ...activity };
    const freeIndex = freeSlots.indexOf(slot);
    if (freeIndex >= 0) {
      if (assigned[freeIndex] === undefined) delete copy.timeWindow;
      else copy.timeWindow = assigned[freeIndex];
    }
    if (typeof activity.order === 'number') copy.order = slot + 1;
    const previousId = reordered[slot - 1]?.id ?? null;
    if (previousId !== previousIdOf.get(activity.id) && copy.practical?.howToGetThere) {
      const { howToGetThere: _stale, ...practical } = copy.practical;
      copy.practical = practical;
    }
    return copy;
  });
  return { ...chapter, activities: next };
}

/** Punto de partida de un viaje: alojamiento con coordenadas, si no el centro de la ciudad. */
export function tripStartPoint(trip) {
  const stay = trip?.accommodation;
  return (
    normalizeCoordinates({ lat: stay?.latitude, lng: stay?.longitude }) ??
    normalizeCoordinates(stay?.coordinates) ??
    normalizeCoordinates({ lat: trip?.destination?.latitude, lng: trip?.destination?.longitude })
  );
}

/**
 * Informe de recorridos por capítulo diario (el capítulo especial no tiene
 * itinerario). Sugiere un orden cuando el ahorro es ≥ 20 % y ≥ 1 km.
 */
export function analyzeStoryRoutes(storyPackage, { start, minSavingsRatio = 0.2, minSavingsKm = 1 } = {}) {
  const places = placesIndex(storyPackage);
  const startPoint = normalizeCoordinates(start) ?? normalizeCoordinates(storyPackage?.metadata?.accommodation?.coordinates);
  const chapters = [...(storyPackage?.chapters ?? [])].sort((a, b) => a.order - b.order);
  return chapters.map((chapter) => {
    const activities = Array.isArray(chapter.activities) ? chapter.activities : [];
    const missingCoordinates = activities.filter((activity) => !activityCoordinates(activity, places)).map((activity) => activity.id);
    const optimized = optimizeDayOrder(activities, { start: startPoint, places });
    const savingsKm = round(optimized.beforeKm - optimized.afterKm);
    const savingsRatio = optimized.beforeKm > 0 ? round(savingsKm / optimized.beforeKm, 3) : 0;
    const suggest = optimized.changed && savingsKm >= minSavingsKm && savingsRatio >= minSavingsRatio;
    return {
      chapterId: chapter.id,
      title: chapter.title,
      date: chapter.date,
      locatable: activities.length - missingCoordinates.length,
      missingCoordinates,
      beforeKm: optimized.beforeKm,
      afterKm: optimized.afterKm,
      savingsKm,
      savingsRatio,
      order: optimized.order,
      suggestion: suggest
        ? `${chapter.title}: el recorrido baja de ${optimized.beforeKm} km a ${optimized.afterKm} km reordenando las actividades.`
        : null,
    };
  });
}

/** Solo los avisos accionables (capítulos con sugerencia de orden). Nunca bloquea nada. */
export function storyRouteWarnings(storyPackage, options) {
  return analyzeStoryRoutes(storyPackage, options)
    .filter((report) => report.suggestion)
    .map(({ chapterId, title, beforeKm, afterKm, savingsKm, order, suggestion }) => ({
      chapterId,
      title,
      beforeKm,
      afterKm,
      savingsKm,
      order,
      message: suggestion,
    }));
}
