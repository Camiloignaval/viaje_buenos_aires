import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import {
  TRIP_ROLES,
  addMemberIfCapacity,
  createTripDocument,
  hasInviteCapacity,
  normalizeTripInput,
  normalizeTripPatch,
  publicTripDetail,
  publicTripSummary,
  roleForUser,
  storyStatusFor,
  tripPatchUpdate,
} from './platformTrips.js';

const BA_ID = 'ba-2026';

const BA_DESTINATION = {
  countryCode: 'ar',
  countryName: 'Argentina',
  cityId: 'nomi-111',
  cityName: 'Buenos Aires',
  adminName: 'CABA',
  latitude: -34.6037,
  longitude: -58.3816,
  timezone: 'America/Argentina/Buenos_Aires',
};

const PARIS_DESTINATION = {
  countryCode: 'fr',
  countryName: 'Francia',
  cityId: 'nomi-222',
  cityName: 'París',
  latitude: 48.8566,
  longitude: 2.3522,
  timezone: 'Europe/Paris',
};

function validInput(overrides = {}) {
  return {
    title: 'Buenos Aires',
    destination: BA_DESTINATION,
    startDateTime: '2026-07-18T09:30',
    endDateTime: '2026-07-21T22:00',
    travelCompanions: 'partner',
    expectedTravelers: 2,
    travelReason: 'honeymoon',
    travelStyle: ['romantic', 'gastronomic'],
    travelBudgetStyle: 'balanced',
    ...overrides,
  };
}

test('normalizeTripInput no autoasigna una historia aunque el destino sea Buenos Aires', () => {
  const normalized = normalizeTripInput(validInput({ title: ' Buenos Aires ' }));
  assert.equal(normalized.baseStoryId, null);
  assert.equal(normalized.destination.countryCode, 'AR');
  assert.equal(normalized.title, 'Buenos Aires');
});

test('normalizeTripInput acepta una asociación explícita compatible', () => {
  assert.equal(normalizeTripInput(validInput({ baseStoryId: BA_ID })).baseStoryId, BA_ID);
  assert.throws(() => normalizeTripInput(validInput({ destination: PARIS_DESTINATION, baseStoryId: BA_ID })), /no es compatible/);
});

test('normalizeTripInput deja baseStoryId null para destinos sin Story Package', () => {
  const normalized = normalizeTripInput(validInput({ destination: PARIS_DESTINATION }));
  assert.equal(normalized.baseStoryId, null);
});

test('normalizeTripInput exige título', () => {
  assert.throws(() => normalizeTripInput(validInput({ title: '  ' })), /título/);
});

test('normalizeTripInput exige país válido (ISO alpha-2)', () => {
  assert.throws(
    () => normalizeTripInput(validInput({ destination: { ...BA_DESTINATION, countryCode: 'Argentina' } })),
    /país del destino/,
  );
});

test('normalizeTripInput exige ciudad (cityId y cityName)', () => {
  assert.throws(
    () => normalizeTripInput(validInput({ destination: { ...BA_DESTINATION, cityName: '' } })),
    /necesita una ciudad/,
  );
});

test('normalizeTripInput exige coordenadas válidas', () => {
  assert.throws(
    () => normalizeTripInput(validInput({ destination: { ...BA_DESTINATION, latitude: 'no-number' } })),
    /coordenadas válidas/,
  );
});

test('normalizeTripInput exige timezone', () => {
  assert.throws(
    () => normalizeTripInput(validInput({ destination: { ...BA_DESTINATION, timezone: '' } })),
    /zona horaria/,
  );
});

test('normalizeTripInput exige fecha/hora con formato local (sin UTC)', () => {
  assert.throws(
    () => normalizeTripInput(validInput({ startDateTime: '2026-07-18T09:30:00.000Z' })),
    /llegada/,
  );
});

test('normalizeTripInput rechaza regreso anterior o igual a la llegada', () => {
  assert.throws(
    () => normalizeTripInput(validInput({ startDateTime: '2026-07-18T09:30', endDateTime: '2026-07-18T09:30' })),
    /después de la llegada/,
  );
  assert.throws(
    () => normalizeTripInput(validInput({ startDateTime: '2026-07-18T22:00', endDateTime: '2026-07-18T09:30' })),
    /después de la llegada/,
  );
});

test('normalizeTripInput permite viajes que empiezan y terminan el mismo día', () => {
  const normalized = normalizeTripInput(
    validInput({ startDateTime: '2026-07-18T09:00', endDateTime: '2026-07-18T21:00' }),
  );
  assert.equal(normalized.startDateTime, '2026-07-18T09:00');
  assert.equal(normalized.endDateTime, '2026-07-18T21:00');
});

test('normalizeTripInput normaliza el alojamiento cuando viene presente', () => {
  const normalized = normalizeTripInput(
    validInput({
      accommodation: { type: 'hotel', name: ' Hotel Aurora ', latitude: -34.6, longitude: -58.4 },
    }),
  );
  assert.deepEqual(normalized.accommodation, {
    type: 'hotel',
    name: 'Hotel Aurora',
    latitude: -34.6,
    longitude: -58.4,
  });
});

test('normalizeTripInput cae a "unknown" ante un tipo de alojamiento desconocido', () => {
  const normalized = normalizeTripInput(validInput({ accommodation: { type: 'castillo' } }));
  assert.equal(normalized.accommodation.type, 'unknown');
});

test('normalizeTripInput omite accommodation, travelContext y travelBudget cuando no vienen (son opcionales)', () => {
  const normalized = normalizeTripInput(validInput());
  assert.equal('accommodation' in normalized, false);
  assert.equal('travelContext' in normalized, false);
  assert.equal('travelBudget' in normalized, false);
});

test('normalizeTripInput recorta travelContext y respeta el límite de largo', () => {
  const normalized = normalizeTripInput(validInput({ travelContext: '  Nos gusta caminar.  ' }));
  assert.equal(normalized.travelContext, 'Nos gusta caminar.');

  assert.throws(
    () => normalizeTripInput(validInput({ travelContext: 'x'.repeat(501) })),
    /no puede superar/,
  );
});

test('normalizeTripInput exige travelCompanions válido (campo obligatorio, sin opción de omitir)', () => {
  assert.throws(() => normalizeTripInput(validInput({ travelCompanions: undefined })), /viven esta historia/);
  assert.throws(() => normalizeTripInput(validInput({ travelCompanions: 'mascotas' })), /viven esta historia/);
  assert.equal(normalizeTripInput(validInput({ travelCompanions: 'solo' })).travelCompanions, 'solo');
});

test('normalizeTripInput exige expectedTravelers entero positivo dentro de un rango razonable', () => {
  assert.throws(() => normalizeTripInput(validInput({ expectedTravelers: 0 })), /cantidad de personas/);
  assert.throws(() => normalizeTripInput(validInput({ expectedTravelers: 1.5 })), /cantidad de personas/);
  assert.throws(() => normalizeTripInput(validInput({ expectedTravelers: 51 })), /cantidad de personas/);
  assert.equal(normalizeTripInput(validInput({ expectedTravelers: '3' })).expectedTravelers, 3);
});

test('normalizeTripInput exige travelReason válido', () => {
  assert.throws(() => normalizeTripInput(validInput({ travelReason: 'fiesta' })), /qué los trae/);
  assert.equal(normalizeTripInput(validInput({ travelReason: 'first_time' })).travelReason, 'first_time');
});

test('normalizeTripInput exige entre 1 y 2 estilos de viaje válidos', () => {
  assert.throws(() => normalizeTripInput(validInput({ travelStyle: [] })), /al menos un estilo/);
  assert.throws(
    () => normalizeTripInput(validInput({ travelStyle: ['romantic', 'cultural', 'nature'] })),
    /como máximo 2/,
  );
  assert.throws(() => normalizeTripInput(validInput({ travelStyle: ['romantic', 'volador'] })), /estilo de viaje/);
  assert.deepEqual(normalizeTripInput(validInput({ travelStyle: ['romantic'] })).travelStyle, ['romantic']);
});

test('normalizeTripInput exige travelBudgetStyle válido', () => {
  assert.throws(() => normalizeTripInput(validInput({ travelBudgetStyle: 'infinito' })), /vivir este viaje/);
});

test('normalizeTripInput exige travelBudget (monto + moneda) solo cuando el estilo es "defined"', () => {
  assert.throws(
    () => normalizeTripInput(validInput({ travelBudgetStyle: 'defined' })),
    /monto del presupuesto/,
  );
  assert.throws(
    () =>
      normalizeTripInput(
        validInput({ travelBudgetStyle: 'defined', travelBudget: { amount: 1000, currency: 'pesos' } }),
      ),
    /moneda del presupuesto/,
  );

  const normalized = normalizeTripInput(
    validInput({ travelBudgetStyle: 'defined', travelBudget: { amount: 1500, currency: 'usd' } }),
  );
  assert.deepEqual(normalized.travelBudget, { amount: 1500, currency: 'USD', style: 'defined' });

  // Con otro estilo, aunque venga un travelBudget en el input, no se persiste.
  const ignored = normalizeTripInput(
    validInput({ travelBudgetStyle: 'balanced', travelBudget: { amount: 1500, currency: 'usd' } }),
  );
  assert.equal('travelBudget' in ignored, false);
});

test('createTripDocument deja al creador como owner y member owner', () => {
  const userId = new ObjectId();
  const trip = createTripDocument(validInput(), userId, { now: '2026-07-09T12:00:00.000Z' });

  assert.equal(String(trip.ownerId), String(userId));
  assert.equal(trip.members.length, 1);
  assert.equal(String(trip.members[0].userId), String(userId));
  assert.equal(trip.members[0].role, 'owner');
  assert.equal(trip.status, 'active');
  assert.equal(trip.baseStoryId, null);
  assert.equal(trip.travelCompanions, 'partner');
  assert.equal(trip.expectedTravelers, 2);
});

// baseStoryId es la única fuente de verdad: storyPackageId era campo muerto
// (siempre null, nadie lo leía) y se dejó de escribir.
test('createTripDocument ya no escribe el campo muerto storyPackageId', () => {
  const trip = createTripDocument(validInput(), new ObjectId(), { now: '2026-07-09T12:00:00.000Z' });
  assert.equal('storyPackageId' in trip, false);
});

test('roleForUser: el creador es owner; otro usuario no tiene rol (no es miembro)', () => {
  const owner = new ObjectId();
  const stranger = new ObjectId();
  const trip = createTripDocument(validInput(), owner, { now: '2026-07-09T12:00:00.000Z' });

  assert.equal(roleForUser(trip, owner), 'owner');
  // Base de la autorización: un no-miembro no tiene rol → requireTripMember (403)
  // y el filtro `members.userId` de listTrips lo dejan afuera.
  assert.equal(roleForUser(trip, stranger), null);
  assert.equal(publicTripSummary(trip, stranger).role, null);
});

test('normalizeTripPatch conserva Story en cambios neutros y no permite cambiar el destino', () => {
  const currentTrip = { ...validInput(), destination: BA_DESTINATION, baseStoryId: BA_ID };
  assert.deepEqual(
    normalizeTripPatch({ title: ' Nuevo ', status: 'archived', ignored: true }, { currentTrip }),
    { title: 'Nuevo', status: 'archived' }
  );
  assert.throws(() => normalizeTripPatch({ destination: PARIS_DESTINATION }, { currentTrip }), /destino no se puede cambiar/);
  // Reenviar el mismo destino se tolera (formularios que mandan todo).
  assert.deepEqual(normalizeTripPatch({ destination: BA_DESTINATION, title: 'X' }, { currentTrip }), { title: 'X' });
  assert.throws(() => normalizeTripPatch({ status: 'deleted' }), /Status de viaje inválido/);
});

const NOW = '2026-12-03T10:00:00.000Z';

function ownedTrip(overrides = {}) {
  return {
    ...validInput(),
    destination: BA_DESTINATION,
    baseStoryId: null,
    storyStatus: 'requested',
    members: [{ userId: new ObjectId(), role: 'owner' }],
    ...overrides,
  };
}

test('normalizeTripPatch edita fechas y valida que la vuelta sea después de la llegada', () => {
  const currentTrip = ownedTrip();
  assert.deepEqual(normalizeTripPatch({ startDateTime: '2026-07-19T10:00', endDateTime: '2026-07-22T20:00' }, { currentTrip, now: NOW }), {
    startDateTime: '2026-07-19T10:00',
    endDateTime: '2026-07-22T20:00',
  });
  // Solo una de las dos fechas: se combina con la guardada.
  assert.deepEqual(normalizeTripPatch({ endDateTime: '2026-07-23T08:00' }, { currentTrip }), { endDateTime: '2026-07-23T08:00' });
  assert.throws(() => normalizeTripPatch({ endDateTime: '2026-07-18T09:00' }, { currentTrip }), /vuelta debe ser después/);
  assert.throws(() => normalizeTripPatch({ startDateTime: '18/07/2026' }, { currentTrip }), /fecha y hora de llegada es inválida/);
  // Mismas fechas ⇒ sin cambios.
  assert.deepEqual(normalizeTripPatch({ startDateTime: currentTrip.startDateTime, endDateTime: currentTrip.endDateTime }, { currentTrip }), {});
});

test('normalizeTripPatch marca la historia publicada como needs-update al cambiar fechas, sin tocar baseStoryId', () => {
  const ready = ownedTrip({ baseStoryId: BA_ID, storyStatus: 'ready' });
  const patch = normalizeTripPatch({ startDateTime: '2026-07-19T10:00' }, { currentTrip: ready, now: NOW });
  assert.equal(patch.storyStatus, 'needs-update');
  assert.equal(patch.storyNeedsUpdateAt, NOW);
  assert.equal('baseStoryId' in patch, false);
  // Legacy sin storyStatus pero con historia también cuenta como publicada.
  assert.equal(normalizeTripPatch({ startDateTime: '2026-07-19T10:00' }, { currentTrip: ownedTrip({ baseStoryId: BA_ID, storyStatus: undefined }) }).storyStatus, 'needs-update');
  // Sin historia publicada, o cambios que no son fechas: el estado no se toca.
  assert.equal('storyStatus' in normalizeTripPatch({ startDateTime: '2026-07-19T10:00' }, { currentTrip: ownedTrip() }), false);
  assert.equal('storyStatus' in normalizeTripPatch({ title: 'Otro', travelPace: 'slow' }, { currentTrip: ready }), false);
});

test('normalizeTripPatch: expectedTravelers nunca menos que los miembros actuales ni más que el máximo', () => {
  const currentTrip = ownedTrip({ members: [{ role: 'owner' }, { role: 'editor' }, { role: 'editor' }] });
  assert.deepEqual(normalizeTripPatch({ expectedTravelers: 4 }, { currentTrip }), { expectedTravelers: 4 });
  assert.deepEqual(normalizeTripPatch({ expectedTravelers: 3 }, { currentTrip }), { expectedTravelers: 3 });
  assert.throws(() => normalizeTripPatch({ expectedTravelers: 2 }, { currentTrip }), /Ya son 3 en este viaje/);
  assert.throws(() => normalizeTripPatch({ expectedTravelers: 51 }, { currentTrip }), /cantidad de personas es inválida/);
});

test('normalizeTripPatch: ocasión especial dentro de las nuevas fechas', () => {
  const currentTrip = ownedTrip({ specialOccasion: { kind: 'birthday', date: '2026-07-19' } });
  assert.deepEqual(
    normalizeTripPatch({ startDateTime: '2026-07-20T10:00', endDateTime: '2026-07-24T10:00', specialOccasion: { kind: 'birthday', date: '2026-07-22' } }, { currentTrip }),
    { startDateTime: '2026-07-20T10:00', endDateTime: '2026-07-24T10:00', specialOccasion: { kind: 'birthday', date: '2026-07-22' } },
  );
  assert.throws(
    () => normalizeTripPatch({ startDateTime: '2026-07-20T10:00', endDateTime: '2026-07-24T10:00', specialOccasion: { kind: 'birthday', date: '2026-07-19' } }, { currentTrip }),
    /debe caer dentro del viaje/,
  );
  // Si cambian las fechas y la ocasión guardada queda afuera, se pide ajustarla.
  assert.throws(() => normalizeTripPatch({ startDateTime: '2026-07-20T10:00', endDateTime: '2026-07-24T10:00' }, { currentTrip }), /quedó fuera de las nuevas fechas/);
});

test('normalizeTripPatch edita campos narrativos y permite quitarlos (null ⇒ $unset)', () => {
  const currentTrip = ownedTrip({ travelerNames: ['Ana'], travelPace: 'slow', travelContext: 'Algo', accommodation: { type: 'hotel', name: 'H' } });
  const patch = normalizeTripPatch(
    { travelerNames: [' Ana ', 'Luis'], travelPace: 'intense', travelContext: ' Primera vez juntos ', accommodation: { type: 'neighborhood', neighborhood: 'Palermo' } },
    { currentTrip },
  );
  assert.deepEqual(patch, {
    travelerNames: ['Ana', 'Luis'],
    travelPace: 'intense',
    travelContext: 'Primera vez juntos',
    accommodation: { type: 'neighborhood', neighborhood: 'Palermo' },
  });
  const cleared = normalizeTripPatch({ travelerNames: [], travelPace: null, travelContext: '', specialOccasion: null, accommodation: null }, { currentTrip });
  assert.deepEqual(tripPatchUpdate(cleared, { now: NOW }), {
    $set: { updatedAt: NOW },
    $unset: { travelerNames: '', travelPace: '', travelContext: '', specialOccasion: '', accommodation: '' },
  });
  assert.deepEqual(tripPatchUpdate({ title: 'T' }, { now: NOW }), { $set: { title: 'T', updatedAt: NOW } });
  assert.throws(() => normalizeTripPatch({ travelPace: 'rapidísimo' }, { currentTrip }), /ritmo del viaje es inválido/);
});

test('publicTripSummary expone storyStatus needs-update', () => {
  assert.equal(publicTripSummary({ _id: new ObjectId(), baseStoryId: BA_ID, storyStatus: 'needs-update' }, null).storyStatus, 'needs-update');
  assert.equal(storyStatusFor({ baseStoryId: BA_ID, storyStatus: 'needs-update' }), 'needs-update');
});

test('normalizeTripPatch ignora baseStoryId: un viajero nunca puede asignarse una historia', () => {
  const currentTrip = { ...validInput(), destination: BA_DESTINATION, baseStoryId: null };
  assert.deepEqual(normalizeTripPatch({ baseStoryId: BA_ID }, { currentTrip }), {});
  assert.deepEqual(normalizeTripPatch({ baseStoryId: 'trip-ajeno', title: 'X' }, { currentTrip }), { title: 'X' });
  assert.deepEqual(normalizeTripPatch({ storyStatus: 'ready' }, { currentTrip }), {});
});

test('createTripDocument marca la historia como solicitada (o lista si es asignación interna)', () => {
  const requested = createTripDocument(validInput(), new ObjectId(), { now: '2026-12-02T10:00:00.000Z' });
  assert.equal(requested.storyStatus, 'requested');
  assert.equal(requested.storyRequestedAt, '2026-12-02T10:00:00.000Z');
  assert.equal('storyReadyAt' in requested, false);

  const ready = createTripDocument(validInput({ baseStoryId: BA_ID }), new ObjectId(), { now: '2026-12-02T10:00:00.000Z' });
  assert.equal(ready.storyStatus, 'ready');
  assert.equal(ready.storyReadyAt, '2026-12-02T10:00:00.000Z');
});

test('storyStatusFor deriva el estado en viajes legacy sin el campo', () => {
  assert.equal(storyStatusFor({ baseStoryId: 'ba-2026' }), 'ready');
  assert.equal(storyStatusFor({ baseStoryId: null }), 'requested');
  assert.equal(storyStatusFor({}), 'requested');
  assert.equal(storyStatusFor({ baseStoryId: null, storyStatus: 'ready' }), 'ready');
});

test('normalizeTripInput acepta travelReason anniversary y other', () => {
  assert.equal(normalizeTripInput(validInput({ travelReason: 'anniversary' })).travelReason, 'anniversary');
  assert.equal(normalizeTripInput(validInput({ travelReason: 'other' })).travelReason, 'other');
});

test('normalizeTripInput normaliza travelerNames (opcional, ≤8, ≤40 caracteres)', () => {
  assert.equal('travelerNames' in normalizeTripInput(validInput()), false);
  assert.equal('travelerNames' in normalizeTripInput(validInput({ travelerNames: ['  ', ''] })), false);
  assert.deepEqual(normalizeTripInput(validInput({ travelerNames: [' Kari ', 'Camilo'] })).travelerNames, ['Kari', 'Camilo']);
  assert.throws(() => normalizeTripInput(validInput({ travelerNames: 'Kari' })), /nombres/);
  assert.throws(() => normalizeTripInput(validInput({ travelerNames: Array.from({ length: 9 }, (_, i) => `P${i}`) })), /como máximo 8/);
  assert.throws(() => normalizeTripInput(validInput({ travelerNames: ['x'.repeat(41)] })), /40 caracteres/);
});

test('normalizeTripInput normaliza specialOccasion con fecha dentro del viaje', () => {
  assert.equal('specialOccasion' in normalizeTripInput(validInput()), false);
  assert.deepEqual(
    normalizeTripInput(validInput({ specialOccasion: { kind: 'birthday', date: '2026-07-20', note: '  Sus 30  ' } })).specialOccasion,
    { kind: 'birthday', date: '2026-07-20', note: 'Sus 30' },
  );
  assert.deepEqual(normalizeTripInput(validInput({ specialOccasion: { kind: 'proposal', date: '' } })).specialOccasion, { kind: 'proposal' });
  assert.throws(() => normalizeTripInput(validInput({ specialOccasion: { kind: 'boda' } })), /ocasión especial es inválida/);
  assert.throws(() => normalizeTripInput(validInput({ specialOccasion: { kind: 'birthday', date: '2026-07-25' } })), /dentro del viaje/);
  assert.throws(() => normalizeTripInput(validInput({ specialOccasion: { kind: 'birthday', date: '2026-02-30' } })), /fecha de la ocasión/);
  assert.throws(() => normalizeTripInput(validInput({ specialOccasion: { kind: 'other', note: 'x'.repeat(141) } })), /140/);
});

test('normalizeTripInput normaliza travelPace opcional', () => {
  assert.equal('travelPace' in normalizeTripInput(validInput()), false);
  assert.equal(normalizeTripInput(validInput({ travelPace: 'slow' })).travelPace, 'slow');
  assert.throws(() => normalizeTripInput(validInput({ travelPace: 'turbo' })), /ritmo/);
});

test('publicTripSummary expone los campos narrativos nuevos cuando existen', () => {
  const userId = new ObjectId();
  const trip = createTripDocument(
    validInput({ travelerNames: ['Kari'], specialOccasion: { kind: 'anniversary' }, travelPace: 'balanced' }),
    userId,
  );
  const summary = publicTripSummary({ ...trip, _id: new ObjectId() }, userId);
  assert.deepEqual(summary.travelerNames, ['Kari']);
  assert.deepEqual(summary.specialOccasion, { kind: 'anniversary' });
  assert.equal(summary.travelPace, 'balanced');
  assert.equal(summary.storyStatus, 'requested');
});

test('publicTripSummary y publicTripDetail exponen el modelo narrativo completo', () => {
  const userId = new ObjectId();
  const trip = {
    _id: new ObjectId(),
    title: 'Buenos Aires',
    destination: BA_DESTINATION,
    baseStoryId: 'ba-2026',
    startDateTime: '2026-07-18T09:30',
    endDateTime: '2026-07-21T22:00',
    accommodation: { type: 'hotel', name: 'Hotel Aurora' },
    travelContext: 'Nos gusta caminar.',
    travelCompanions: 'partner',
    expectedTravelers: 2,
    travelReason: 'honeymoon',
    travelStyle: ['romantic', 'gastronomic'],
    travelBudgetStyle: 'defined',
    travelBudget: { amount: 1500, currency: 'USD', style: 'defined' },
    status: 'active',
    updatedAt: '2026-07-09T12:00:00.000Z',
    createdAt: '2026-07-09T11:00:00.000Z',
    members: [{ userId, role: 'owner', joinedAt: '2026-07-09T11:00:00.000Z' }],
  };

  assert.deepEqual(publicTripSummary(trip, userId), {
    id: String(trip._id),
    title: 'Buenos Aires',
    destination: BA_DESTINATION,
    baseStoryId: 'ba-2026',
    storyStatus: 'ready',
    status: 'active',
    role: 'owner',
    updatedAt: '2026-07-09T12:00:00.000Z',
    startDateTime: '2026-07-18T09:30',
    endDateTime: '2026-07-21T22:00',
    accommodation: { type: 'hotel', name: 'Hotel Aurora' },
    travelContext: 'Nos gusta caminar.',
    travelCompanions: 'partner',
    expectedTravelers: 2,
    travelReason: 'honeymoon',
    travelStyle: ['romantic', 'gastronomic'],
    travelBudgetStyle: 'defined',
    travelBudget: { amount: 1500, currency: 'USD', style: 'defined' },
  });
  assert.equal(publicTripDetail(trip, userId).members[0].userId, String(userId));
});

test('publicTripSummary conserva el shape legacy intacto (destination string, sin fechas ni perfil narrativo)', () => {
  const userId = new ObjectId();
  const legacyTrip = {
    _id: new ObjectId(),
    title: 'Buenos Aires',
    destination: 'Buenos Aires',
    baseStoryId: 'ba-2026',
    status: 'active',
    updatedAt: '2026-07-09T12:00:00.000Z',
    members: [{ userId, role: 'owner', joinedAt: '2026-07-09T11:00:00.000Z' }],
  };

  const summary = publicTripSummary(legacyTrip, userId);
  assert.deepEqual(summary, {
    id: String(legacyTrip._id),
    title: 'Buenos Aires',
    destination: 'Buenos Aires',
    baseStoryId: 'ba-2026',
    storyStatus: 'ready',
    status: 'active',
    role: 'owner',
    updatedAt: '2026-07-09T12:00:00.000Z',
  });
  assert.equal('startDateTime' in summary, false);
  assert.equal('accommodation' in summary, false);
  assert.equal('travelCompanions' in summary, false);
  assert.equal('travelStyle' in summary, false);
});

test('publicTripSummary conserva viajes de la etapa anterior (sin perfil narrativo, pero con fechas/alojamiento)', () => {
  const userId = new ObjectId();
  const previousStageTrip = {
    _id: new ObjectId(),
    title: 'Buenos Aires',
    destination: BA_DESTINATION,
    baseStoryId: 'ba-2026',
    startDateTime: '2026-07-18T09:30',
    endDateTime: '2026-07-21T22:00',
    status: 'active',
    updatedAt: '2026-07-09T12:00:00.000Z',
    members: [{ userId, role: 'owner', joinedAt: '2026-07-09T11:00:00.000Z' }],
  };

  const summary = publicTripSummary(previousStageTrip, userId);
  assert.equal(summary.startDateTime, '2026-07-18T09:30');
  assert.equal('travelCompanions' in summary, false);
  assert.equal('travelBudgetStyle' in summary, false);
});

// --- Etapa 6: cupo y alta atómica de miembros ---

test('TRIP_ROLES define owner y editor (sin roles extra en este MVP)', () => {
  assert.deepEqual(Object.values(TRIP_ROLES).sort(), ['editor', 'owner']);
});

test('hasInviteCapacity cuenta members + pendientes no vencidas contra expectedTravelers', () => {
  // Viaje para 2 (owner + 1). Con 1 miembro y 0 pendientes hay lugar.
  assert.equal(hasInviteCapacity({ membersCount: 1, pendingCount: 0, expectedTravelers: 2 }), true);
  // Con 1 miembro y 1 pendiente ya se llenó el cupo esperado → no invitar más.
  assert.equal(hasInviteCapacity({ membersCount: 1, pendingCount: 1, expectedTravelers: 2 }), false);
  // Con el cupo ya completo por miembros tampoco.
  assert.equal(hasInviteCapacity({ membersCount: 2, pendingCount: 0, expectedTravelers: 2 }), false);
});

function fakeTripsCollection({ matchedCount, trip }) {
  return {
    async updateOne() {
      return { matchedCount, modifiedCount: matchedCount };
    },
    async findOne() {
      return trip;
    },
  };
}

test('addMemberIfCapacity: alta exitosa cuando el update condicional matchea', async () => {
  const trips = fakeTripsCollection({ matchedCount: 1 });
  const result = await addMemberIfCapacity(trips, {
    tripId: new ObjectId(),
    userId: new ObjectId(),
    now: '2026-07-10T12:00:00.000Z',
  });
  assert.deepEqual(result, { outcome: 'added' });
});

test('addMemberIfCapacity: idempotente si el usuario ya es miembro (matchedCount 0 + ya presente)', async () => {
  const userId = new ObjectId();
  const trips = fakeTripsCollection({
    matchedCount: 0,
    trip: { _id: new ObjectId(), members: [{ userId, role: 'owner' }], expectedTravelers: 2 },
  });
  const result = await addMemberIfCapacity(trips, { tripId: new ObjectId(), userId });
  assert.deepEqual(result, { outcome: 'already-member' });
});

test('addMemberIfCapacity: cupo lleno si no matchea y el usuario no está en members', async () => {
  const trips = fakeTripsCollection({
    matchedCount: 0,
    trip: { _id: new ObjectId(), members: [{ userId: new ObjectId(), role: 'owner' }, { userId: new ObjectId(), role: 'editor' }], expectedTravelers: 2 },
  });
  const result = await addMemberIfCapacity(trips, { tripId: new ObjectId(), userId: new ObjectId() });
  assert.deepEqual(result, { outcome: 'capacity-full' });
});

test('addMemberIfCapacity: trip inexistente cuando no matchea y findOne no encuentra el viaje', async () => {
  const trips = fakeTripsCollection({ matchedCount: 0, trip: null });
  const result = await addMemberIfCapacity(trips, { tripId: new ObjectId(), userId: new ObjectId() });
  assert.deepEqual(result, { outcome: 'trip-not-found' });
});
