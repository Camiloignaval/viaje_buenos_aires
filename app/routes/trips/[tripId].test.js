import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import { createTripHandler } from './[tripId].js';

function response() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name] = value; },
  };
}

const ownerId = new ObjectId();
const tripId = new ObjectId();
const NOW = new Date('2026-12-03T10:00:00.000Z');

function storedTrip(overrides = {}) {
  return {
    _id: tripId,
    title: 'Buenos Aires',
    destination: { countryCode: 'AR', countryName: 'Argentina', cityId: 'nomi-111', cityName: 'Buenos Aires', latitude: -34.6, longitude: -58.38, timezone: 'America/Argentina/Buenos_Aires' },
    startDateTime: '2026-07-18T09:30',
    endDateTime: '2026-07-21T22:00',
    expectedTravelers: 2,
    baseStoryId: 'ba-2026',
    storyStatus: 'ready',
    status: 'active',
    members: [{ userId: ownerId, role: 'owner' }, { userId: new ObjectId(), role: 'editor' }],
    ...overrides,
  };
}

function setup({ role = 'owner', trip = storedTrip() } = {}) {
  const updates = [];
  let current = trip;
  const handler = createTripHandler({
    applyCors: () => false,
    requireTripMember: async () => ({ trip: current, role, user: { userId: String(ownerId) } }),
    requireTripRole: async (_req, res, _id, roles) => {
      if (!roles.includes(role)) { res.status(403).json({ error: 'No tienes permisos para esta acción.' }); return null; }
      return { trip: current, role, user: { userId: String(ownerId) } };
    },
    getTripsCollection: async () => ({
      updateOne: async (filter, update) => {
        updates.push({ filter, update });
        current = { ...current, ...update.$set };
        for (const key of Object.keys(update.$unset ?? {})) delete current[key];
      },
      findOne: async () => current,
    }),
    now: () => NOW,
  });
  return { handler, updates };
}

test('PATCH /api/trips/:id: el owner cambia fechas y la historia publicada queda needs-update (sigue legible)', async () => {
  const { handler, updates } = setup();
  const res = response();
  await handler({ method: 'PATCH', query: { tripId: String(tripId) }, body: { startDateTime: '2026-07-19T09:30', endDateTime: '2026-07-22T22:00' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.trip.storyStatus, 'needs-update');
  assert.equal(res.body.trip.baseStoryId, 'ba-2026');
  assert.equal(res.body.trip.startDateTime, '2026-07-19T09:30');
  assert.equal(updates[0].update.$set.updatedAt, NOW.toISOString());
  assert.equal(updates[0].update.$set.storyNeedsUpdateAt, NOW.toISOString());
});

test('PATCH /api/trips/:id rechaza cambiar el destino y no escribe nada', async () => {
  const { handler, updates } = setup();
  const res = response();
  await handler({ method: 'PATCH', query: { tripId: String(tripId) }, body: { destination: { countryCode: 'FR', cityId: 'nomi-222', cityName: 'París' } } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /destino no se puede cambiar/);
  assert.equal(updates.length, 0);
});

test('PATCH /api/trips/:id ignora baseStoryId/storyStatus del viajero', async () => {
  const { handler, updates } = setup({ trip: storedTrip({ baseStoryId: null, storyStatus: 'requested' }) });
  const res = response();
  await handler({ method: 'PATCH', query: { tripId: String(tripId) }, body: { baseStoryId: 'ba-2026', storyStatus: 'ready', title: 'Nuevo' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(updates[0].update, { $set: { title: 'Nuevo', updatedAt: NOW.toISOString() } });
  assert.equal(res.body.trip.storyStatus, 'requested');
});

test('PATCH /api/trips/:id: cupo no menor a los miembros y solo owners', async () => {
  const { handler } = setup();
  const res = response();
  await handler({ method: 'PATCH', query: { tripId: String(tripId) }, body: { expectedTravelers: 1 } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /Ya son 2/);

  const editor = setup({ role: 'editor' });
  const forbidden = response();
  await editor.handler({ method: 'PATCH', query: { tripId: String(tripId) }, body: { title: 'X' } }, forbidden);
  assert.equal(forbidden.statusCode, 403);
  assert.equal(editor.updates.length, 0);
});

test('PATCH /api/trips/:id quita campos opcionales con $unset', async () => {
  const { handler, updates } = setup({ trip: storedTrip({ travelPace: 'slow', travelerNames: ['Ana'] }) });
  const res = response();
  await handler({ method: 'PATCH', query: { tripId: String(tripId) }, body: JSON.stringify({ travelPace: null, travelerNames: [] }) }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(updates[0].update.$unset, { travelPace: '', travelerNames: '' });
  assert.equal(res.body.trip.travelPace, undefined);
});
