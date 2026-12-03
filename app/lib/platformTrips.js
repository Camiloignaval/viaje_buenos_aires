import { toObjectId } from './platformMongo.js';
import { isStaticBaseStory, isStaticBaseStoryCompatibleWithTrip } from './platformStories.js';

// El catálogo (platformStories) es el dueño del id canónico; se re-exporta para
// no duplicar la constante ni romper importadores existentes.

export const TRIP_STATUSES = Object.freeze({
  active: 'active',
  archived: 'archived',
});

// Roles de miembro. `owner` administra (invitar/revocar/editar); `editor` es un
// miembro colaborador de solo lectura en este MVP (lista el viaje, abre Portada y
// Experience, lee contenido conectado). No hay más roles todavía.
export const TRIP_ROLES = Object.freeze({
  owner: 'owner',
  editor: 'editor',
});

const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const DATETIME_LOCAL_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const TRAVEL_CONTEXT_MAX_LENGTH = 500;
const MAX_TRAVEL_STYLES = 2;
const MAX_EXPECTED_TRAVELERS = 50;
const ACCOMMODATION_TYPES = Object.freeze({
  hotel: 'hotel',
  address: 'address',
  neighborhood: 'neighborhood',
  unknown: 'unknown',
});
export const TRAVEL_COMPANIONS = Object.freeze({
  partner: 'partner',
  family: 'family',
  friends: 'friends',
  coworkers: 'coworkers',
  solo: 'solo',
  other: 'other',
});
export const TRAVEL_REASONS = Object.freeze({
  honeymoon: 'honeymoon',
  birthday: 'birthday',
  vacation: 'vacation',
  celebration: 'celebration',
  family_reunion: 'family_reunion',
  work: 'work',
  studies: 'studies',
  first_time: 'first_time',
  anniversary: 'anniversary',
  other: 'other',
});

// Estado editorial de la historia del viaje. `requested`: el viaje existe y el
// equipo prepara su historia; `ready`: tiene un baseStoryId publicado;
// `needs-update`: la historia publicada sigue legible, pero las fechas del viaje
// cambiaron después y el equipo tiene que ajustarla.
export const STORY_STATUSES = Object.freeze({
  requested: 'requested',
  ready: 'ready',
  needsUpdate: 'needs-update',
});
export const SPECIAL_OCCASION_KINDS = Object.freeze({
  birthday: 'birthday',
  anniversary: 'anniversary',
  proposal: 'proposal',
  other: 'other',
});
export const TRAVEL_PACES = Object.freeze({
  slow: 'slow',
  balanced: 'balanced',
  intense: 'intense',
});
const MAX_TRAVELER_NAMES = 8;
const TRAVELER_NAME_MAX_LENGTH = 40;
const SPECIAL_OCCASION_NOTE_MAX_LENGTH = 140;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const TRAVEL_STYLES = Object.freeze({
  romantic: 'romantic',
  relaxed: 'relaxed',
  adventurous: 'adventurous',
  cultural: 'cultural',
  gastronomic: 'gastronomic',
  photographic: 'photographic',
  nightlife: 'nightlife',
  nature: 'nature',
  shopping: 'shopping',
});
export const TRAVEL_BUDGET_STYLES = Object.freeze({
  carefree: 'carefree',
  balanced: 'balanced',
  simple: 'simple',
  defined: 'defined',
});

function normalizeDestination(input = {}) {
  const countryCode = String(input.countryCode ?? '').trim().toUpperCase();
  const countryName = String(input.countryName ?? '').trim();
  const cityId = String(input.cityId ?? '').trim();
  const cityName = String(input.cityName ?? '').trim();
  const adminName = input.adminName ? String(input.adminName).trim() : '';
  const latitude = Number(input.latitude);
  const longitude = Number(input.longitude);
  const timezone = String(input.timezone ?? '').trim();

  if (!COUNTRY_CODE_PATTERN.test(countryCode)) {
    throw new Error('El país del destino es inválido.');
  }
  if (!countryName) {
    throw new Error('El destino necesita el nombre del país.');
  }
  if (!cityId || !cityName) {
    throw new Error('El viaje necesita una ciudad.');
  }
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error('La ciudad necesita coordenadas válidas.');
  }
  if (!timezone) {
    throw new Error('La ciudad necesita una zona horaria.');
  }

  return {
    countryCode,
    countryName,
    cityId,
    cityName,
    ...(adminName ? { adminName } : {}),
    latitude,
    longitude,
    timezone,
  };
}

function normalizeDateTime(value, label) {
  const raw = String(value ?? '').trim();
  if (!DATETIME_LOCAL_PATTERN.test(raw)) {
    throw new Error(`La fecha y hora de ${label} es inválida.`);
  }
  return raw;
}

function normalizeAccommodation(input) {
  if (input == null) return undefined;

  const type = ACCOMMODATION_TYPES[input.type] ?? ACCOMMODATION_TYPES.unknown;
  const accommodation = { type };

  if (input.name) accommodation.name = String(input.name).trim();
  if (input.address) accommodation.address = String(input.address).trim();
  if (input.neighborhood) accommodation.neighborhood = String(input.neighborhood).trim();
  if (input.placeId) accommodation.placeId = String(input.placeId).trim();

  if (input.latitude != null && input.longitude != null) {
    const latitude = Number(input.latitude);
    const longitude = Number(input.longitude);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      accommodation.latitude = latitude;
      accommodation.longitude = longitude;
    }
  }

  return accommodation;
}

function normalizeTravelContext(value) {
  if (value == null) return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  if (text.length > TRAVEL_CONTEXT_MAX_LENGTH) {
    throw new Error(`El contexto no puede superar los ${TRAVEL_CONTEXT_MAX_LENGTH} caracteres.`);
  }
  return text;
}

// Quiénes, cuántos, por qué y cómo — el perfil narrativo del viaje (spec
// "Alaia"). Son preguntas obligatorias en el wizard (sin opción de omitir,
// a diferencia de accommodation/travelContext): se validan igual de estricto
// en el server, no solo en el cliente.
function normalizeTravelCompanions(value) {
  const key = String(value ?? '');
  if (!TRAVEL_COMPANIONS[key]) {
    throw new Error('Cuéntanos quiénes viven esta historia contigo.');
  }
  return key;
}

function normalizeExpectedTravelers(value) {
  const travelers = Number(value);
  if (!Number.isInteger(travelers) || travelers < 1 || travelers > MAX_EXPECTED_TRAVELERS) {
    throw new Error('La cantidad de personas es inválida.');
  }
  return travelers;
}

function normalizeTravelReason(value) {
  const key = String(value ?? '');
  if (!TRAVEL_REASONS[key]) {
    throw new Error('Cuéntanos qué los trae hasta aquí.');
  }
  return key;
}

function normalizeTravelStyle(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('Elige al menos un estilo de viaje.');
  }
  if (value.length > MAX_TRAVEL_STYLES) {
    throw new Error(`Elige como máximo ${MAX_TRAVEL_STYLES} estilos de viaje.`);
  }
  const styles = [...new Set(value.map((item) => String(item)))];
  if (styles.some((style) => !TRAVEL_STYLES[style])) {
    throw new Error('El estilo de viaje es inválido.');
  }
  return styles;
}

function normalizeTravelBudgetStyle(value) {
  const key = String(value ?? '');
  if (!TRAVEL_BUDGET_STYLES[key]) {
    throw new Error('Cuéntanos cómo les gustaría vivir este viaje.');
  }
  return key;
}

// El monto es SOLO si el estilo elegido es "definir un presupuesto" — para
// cualquier otro estilo, no se persiste (no tiene sentido guardar un monto
// que la persona no quiso dar).
function normalizeTravelBudget(budgetStyle, input) {
  if (budgetStyle !== TRAVEL_BUDGET_STYLES.defined) return undefined;

  const amount = Number(input?.amount);
  const currency = String(input?.currency ?? '').trim().toUpperCase();
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('El monto del presupuesto es inválido.');
  }
  if (!CURRENCY_CODE_PATTERN.test(currency)) {
    throw new Error('La moneda del presupuesto es inválida.');
  }

  return { amount, currency, style: budgetStyle };
}

// Campos narrativos opcionales (wizard v2): nombres de quienes viajan, ocasión
// especial y ritmo. Ausentes o vacíos ⇒ no se persisten; presentes ⇒ se validan.
function normalizeTravelerNames(value) {
  if (value == null) return undefined;
  if (!Array.isArray(value)) throw new Error('Los nombres de quienes viajan son inválidos.');
  const names = value.map((item) => String(item ?? '').trim()).filter(Boolean);
  if (names.length === 0) return undefined;
  if (names.length > MAX_TRAVELER_NAMES) {
    throw new Error(`Pueden indicar como máximo ${MAX_TRAVELER_NAMES} nombres.`);
  }
  if (names.some((name) => name.length > TRAVELER_NAME_MAX_LENGTH)) {
    throw new Error(`Cada nombre puede tener como máximo ${TRAVELER_NAME_MAX_LENGTH} caracteres.`);
  }
  return names;
}

function isCalendarDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function normalizeSpecialOccasion(input, { startDateTime, endDateTime }) {
  if (input == null) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('La ocasión especial es inválida.');
  const kind = String(input.kind ?? '');
  if (!SPECIAL_OCCASION_KINDS[kind]) throw new Error('La ocasión especial es inválida.');
  const occasion = { kind };

  if (input.date != null && String(input.date).trim() !== '') {
    const date = String(input.date).trim();
    if (!isCalendarDate(date)) throw new Error('La fecha de la ocasión especial es inválida.');
    if (date < startDateTime.slice(0, 10) || date > endDateTime.slice(0, 10)) {
      throw new Error('La fecha de la ocasión especial debe caer dentro del viaje.');
    }
    occasion.date = date;
  }

  if (input.note != null && String(input.note).trim() !== '') {
    const note = String(input.note).trim();
    if (note.length > SPECIAL_OCCASION_NOTE_MAX_LENGTH) {
      throw new Error(`La nota de la ocasión puede tener como máximo ${SPECIAL_OCCASION_NOTE_MAX_LENGTH} caracteres.`);
    }
    occasion.note = note;
  }

  return occasion;
}

function normalizeTravelPace(value) {
  if (value == null || String(value).trim() === '') return undefined;
  const key = String(value);
  if (!TRAVEL_PACES[key]) throw new Error('El ritmo del viaje es inválido.');
  return key;
}

/** Estado de la historia; los viajes legacy sin el campo se derivan de baseStoryId. */
export function storyStatusFor(trip) {
  if (Object.values(STORY_STATUSES).includes(trip?.storyStatus)) {
    return trip.storyStatus;
  }
  return trip?.baseStoryId ? STORY_STATUSES.ready : STORY_STATUSES.requested;
}

// Asignación server-internal (bootstrap): solo historias del registro estático.
// Las historias runtime se asignan exclusivamente desde el endpoint de admin.
function normalizeBaseStoryId(value, tripShape) {
  if (value == null || String(value).trim() === '') return null;
  const baseStoryId = String(value).trim();
  if (!isStaticBaseStory(baseStoryId)) {
    throw new Error(`La historia "${baseStoryId}" no existe en el catálogo publicado.`);
  }
  if (!isStaticBaseStoryCompatibleWithTrip(baseStoryId, tripShape)) {
    throw new Error(`La historia "${baseStoryId}" no es compatible con el destino y las fechas del viaje.`);
  }
  return baseStoryId;
}

export function normalizeTripInput(input = {}) {
  const title = String(input.title ?? '').trim();
  if (!title) {
    throw new Error('El viaje necesita un título.');
  }

  const destination = normalizeDestination(input.destination);
  const startDateTime = normalizeDateTime(input.startDateTime, 'llegada');
  const endDateTime = normalizeDateTime(input.endDateTime, 'regreso');
  if (endDateTime <= startDateTime) {
    throw new Error('La vuelta debe ser después de la llegada.');
  }

  const accommodation = normalizeAccommodation(input.accommodation);
  const travelContext = normalizeTravelContext(input.travelContext);

  const travelCompanions = normalizeTravelCompanions(input.travelCompanions);
  const expectedTravelers = normalizeExpectedTravelers(input.expectedTravelers);
  const travelReason = normalizeTravelReason(input.travelReason);
  const travelStyle = normalizeTravelStyle(input.travelStyle);
  const travelBudgetStyle = normalizeTravelBudgetStyle(input.travelBudgetStyle);
  const travelBudget = normalizeTravelBudget(travelBudgetStyle, input.travelBudget);
  const travelerNames = normalizeTravelerNames(input.travelerNames);
  const specialOccasion = normalizeSpecialOccasion(input.specialOccasion, { startDateTime, endDateTime });
  const travelPace = normalizeTravelPace(input.travelPace);

  return {
    title,
    destination,
    startDateTime,
    endDateTime,
    // La asociación Trip → Story siempre es explícita. El destino no selecciona contenido.
    baseStoryId: normalizeBaseStoryId(input.baseStoryId, { destination, startDateTime, endDateTime }),
    travelCompanions,
    expectedTravelers,
    travelReason,
    travelStyle,
    travelBudgetStyle,
    ...(accommodation ? { accommodation } : {}),
    ...(travelContext ? { travelContext } : {}),
    ...(travelBudget ? { travelBudget } : {}),
    ...(travelerNames ? { travelerNames } : {}),
    ...(specialOccasion ? { specialOccasion } : {}),
    ...(travelPace ? { travelPace } : {}),
  };
}

export function createTripDocument(input, userId, { now = new Date().toISOString() } = {}) {
  const normalized = normalizeTripInput(input);
  const ownerId = toObjectId(userId, 'userId');
  const storyStatus = normalized.baseStoryId ? STORY_STATUSES.ready : STORY_STATUSES.requested;

  return {
    ...normalized,
    storyStatus,
    ...(storyStatus === STORY_STATUSES.ready ? { storyReadyAt: now } : { storyRequestedAt: now }),
    ownerId,
    members: [{ userId: ownerId, role: 'owner', joinedAt: now }],
    status: TRIP_STATUSES.active,
    createdAt: now,
    updatedAt: now,
  };
}

// Campos opcionales que la edición puede quitar: `null`/vacío ⇒ `$unset`.
const CLEARABLE_PATCH_FIELDS = Object.freeze([
  'travelerNames',
  'specialOccasion',
  'travelPace',
  'travelContext',
  'accommodation',
]);

function sameDestination(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return String(a.cityId ?? '') === String(b.cityId ?? '') && String(a.countryCode ?? '').toUpperCase() === String(b.countryCode ?? '').toUpperCase();
}

/**
 * Edición de un viaje por su owner. Editables: título, fechas, cantidad de
 * personas (nunca menos que los miembros actuales), nombres, ocasión especial,
 * ritmo, contexto y alojamiento. El destino NO se edita (otro destino es otro
 * viaje) y `baseStoryId`/`storyStatus` jamás vienen del viajero.
 *
 * Si cambian las fechas de un viaje con historia publicada, la historia queda
 * `needs-update`: sigue legible y el equipo editorial la ajusta.
 *
 * Los campos opcionales enviados como `null` (o vacíos) se devuelven como `null`
 * para que `tripPatchUpdate` los convierta en `$unset`.
 */
export function normalizeTripPatch(input = {}, { currentTrip = {}, now = new Date().toISOString() } = {}) {
  const patch = {};

  if ('title' in input) {
    const title = String(input.title ?? '').trim();
    if (!title) {
      throw new Error('El título no puede quedar vacío.');
    }
    patch.title = title;
  }

  // `baseStoryId` NO es editable por viajeros: solo el server (bootstrap) y el
  // endpoint de admin lo asignan. Si llega en el body se ignora en silencio.
  // El destino tampoco: un destino nuevo es un viaje nuevo. Reenviar el mismo
  // destino (formularios que mandan todo) se tolera y se ignora.
  if ('destination' in input && !sameDestination(input.destination, currentTrip.destination)) {
    throw new Error('El destino no se puede cambiar. Si el viaje es a otro lugar, creen un viaje nuevo.');
  }

  const datesTouched = 'startDateTime' in input || 'endDateTime' in input;
  const startDateTime = 'startDateTime' in input ? normalizeDateTime(input.startDateTime, 'llegada') : currentTrip.startDateTime;
  const endDateTime = 'endDateTime' in input ? normalizeDateTime(input.endDateTime, 'regreso') : currentTrip.endDateTime;
  if (datesTouched) {
    if (!startDateTime || !endDateTime) throw new Error('El viaje necesita fecha de llegada y de regreso.');
    if (endDateTime <= startDateTime) throw new Error('La vuelta debe ser después de la llegada.');
    if (startDateTime !== currentTrip.startDateTime) patch.startDateTime = startDateTime;
    if (endDateTime !== currentTrip.endDateTime) patch.endDateTime = endDateTime;
  }
  const datesChanged = 'startDateTime' in patch || 'endDateTime' in patch;

  if ('expectedTravelers' in input) {
    const expectedTravelers = normalizeExpectedTravelers(input.expectedTravelers);
    const membersCount = currentTrip.members?.length ?? 1;
    if (expectedTravelers < membersCount) {
      throw new Error(`Ya son ${membersCount} en este viaje: la cantidad de personas no puede ser menor.`);
    }
    patch.expectedTravelers = expectedTravelers;
  }

  if ('travelerNames' in input) {
    patch.travelerNames = normalizeTravelerNames(input.travelerNames) ?? null;
  }

  if ('specialOccasion' in input) {
    patch.specialOccasion = normalizeSpecialOccasion(input.specialOccasion, { startDateTime: startDateTime ?? '', endDateTime: endDateTime ?? '' }) ?? null;
  } else if (datesChanged && currentTrip.specialOccasion?.date) {
    const date = currentTrip.specialOccasion.date;
    if (date < startDateTime.slice(0, 10) || date > endDateTime.slice(0, 10)) {
      throw new Error('La fecha especial quedó fuera de las nuevas fechas. Ajústenla o quítenla antes de guardar.');
    }
  }

  if ('travelPace' in input) {
    patch.travelPace = normalizeTravelPace(input.travelPace) ?? null;
  }

  if ('travelContext' in input) {
    patch.travelContext = normalizeTravelContext(input.travelContext) ?? null;
  }

  if ('accommodation' in input) {
    patch.accommodation = normalizeAccommodation(input.accommodation) ?? null;
  }

  // La historia publicada sigue legible; solo se marca para que el equipo la ajuste.
  if (datesChanged && storyStatusFor(currentTrip) === STORY_STATUSES.ready) {
    patch.storyStatus = STORY_STATUSES.needsUpdate;
    patch.storyNeedsUpdateAt = now;
  }

  if ('status' in input) {
    if (!Object.values(TRIP_STATUSES).includes(input.status)) {
      throw new Error('Status de viaje inválido.');
    }
    patch.status = input.status;
  }

  return patch;
}

/** Traduce el patch normalizado a la actualización de Mongo (`null` ⇒ `$unset`). */
export function tripPatchUpdate(patch, { now = new Date().toISOString() } = {}) {
  const $set = { updatedAt: now };
  const $unset = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null && CLEARABLE_PATCH_FIELDS.includes(key)) $unset[key] = '';
    else $set[key] = value;
  }
  return Object.keys($unset).length ? { $set, $unset } : { $set };
}

export function roleForUser(trip, userId) {
  const member = trip.members?.find((item) => String(item.userId) === String(userId));
  return member?.role ?? null;
}

// Cupo del viaje = `expectedTravelers` (total esperado, incluye al owner). Chequeo
// puro para el momento de CREAR una invitación: no sobre-invitar contando miembros
// actuales + invitaciones pendientes no vencidas. Las vencidas/revocadas/rechazadas
// no reservan cupo (no se cuentan). El chequeo de ACEPTAR es atómico y vive abajo.
export function hasInviteCapacity({ membersCount, pendingCount, expectedTravelers }) {
  return membersCount + pendingCount < expectedTravelers;
}

// Alta atómica de miembro: UNA sola operación que respeta el cupo y no duplica.
// La BD es la única autoridad del cupo (evita carreras entre dos aceptaciones por
// el último lugar). El `$expr` compara el tamaño real de `members` contra
// `expectedTravelers`; `$ne` impide duplicar. Devuelve el desenlace para que el
// llamador distinga alta / ya-miembro (idempotente) / cupo lleno sin condiciones
// de carrera. No confía en ningún cálculo previo del frontend.
export async function addMemberIfCapacity(trips, { tripId, userId, role = TRIP_ROLES.editor, now = new Date().toISOString() }) {
  const tripObjectId = toObjectId(tripId, 'tripId');
  const userObjectId = toObjectId(userId, 'userId');

  const result = await trips.updateOne(
    {
      _id: tripObjectId,
      'members.userId': { $ne: userObjectId },
      $expr: { $lt: [{ $size: '$members' }, '$expectedTravelers'] },
    },
    {
      $push: { members: { userId: userObjectId, role, joinedAt: now } },
      $set: { updatedAt: now },
    }
  );

  if (result.matchedCount === 1) {
    return { outcome: 'added' };
  }

  // matchedCount 0 → o ya es miembro (idempotente) o no hay cupo. Un findOne
  // desambigua sin reservar cupo ni arriesgar una doble alta.
  const trip = await trips.findOne({ _id: tripObjectId });
  if (!trip) return { outcome: 'trip-not-found' };
  const alreadyMember = (trip.members ?? []).some((m) => String(m.userId) === String(userObjectId));
  if (alreadyMember) return { outcome: 'already-member' };
  return { outcome: 'capacity-full' };
}

// Los viajes legacy tienen `destination` como string y no tienen fechas,
// alojamiento ni contexto: se exponen tal cual, sin inventar valores.
export function publicTripSummary(trip, userId) {
  const summary = {
    id: String(trip._id),
    title: trip.title,
    destination: trip.destination,
    baseStoryId: trip.baseStoryId,
    storyStatus: storyStatusFor(trip),
    status: trip.status,
    role: roleForUser(trip, userId),
    updatedAt: trip.updatedAt,
  };

  if (trip.startDateTime) summary.startDateTime = trip.startDateTime;
  if (trip.endDateTime) summary.endDateTime = trip.endDateTime;
  if (trip.accommodation) summary.accommodation = trip.accommodation;
  if (trip.travelContext) summary.travelContext = trip.travelContext;
  if (trip.travelCompanions) summary.travelCompanions = trip.travelCompanions;
  if (trip.expectedTravelers) summary.expectedTravelers = trip.expectedTravelers;
  if (trip.travelReason) summary.travelReason = trip.travelReason;
  if (trip.travelStyle) summary.travelStyle = trip.travelStyle;
  if (trip.travelBudgetStyle) summary.travelBudgetStyle = trip.travelBudgetStyle;
  if (trip.travelBudget) summary.travelBudget = trip.travelBudget;
  if (trip.travelerNames?.length) summary.travelerNames = trip.travelerNames;
  if (trip.specialOccasion) summary.specialOccasion = trip.specialOccasion;
  if (trip.travelPace) summary.travelPace = trip.travelPace;

  return summary;
}

export function publicTripDetail(trip, userId) {
  return {
    ...publicTripSummary(trip, userId),
    createdAt: trip.createdAt,
    members: (trip.members ?? []).map((member) => ({
      userId: String(member.userId),
      role: member.role,
      joinedAt: member.joinedAt,
    })),
  };
}
