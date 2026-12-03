import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import { createTripsHandler } from './trips.js';

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {},
  };
}

const userId = new ObjectId();

function body(overrides = {}) {
  return {
    title: 'Lisboa',
    destination: {
      countryCode: 'PT',
      countryName: 'Portugal',
      cityId: 'nomi-lis',
      cityName: 'Lisboa',
      latitude: 38.72,
      longitude: -9.14,
      timezone: 'Europe/Lisbon',
    },
    startDateTime: '2027-03-01T10:00',
    endDateTime: '2027-03-03T18:00',
    travelCompanions: 'partner',
    expectedTravelers: 2,
    travelReason: 'vacation',
    travelStyle: ['cultural'],
    travelBudgetStyle: 'balanced',
    ...overrides,
  };
}

function handlerWith({ notify }) {
  const inserted = [];
  const handler = createTripsHandler({
    applyCors: () => false,
    requireUser: async () => ({ userId: String(userId), email: 'kari@example.com' }),
    getTripsCollection: async () => ({
      insertOne: async (doc) => {
        inserted.push(doc);
        return { insertedId: new ObjectId() };
      },
    }),
    getUsersCollection: async () => ({
      findOne: async () => ({ _id: userId, displayName: 'Kari', email: 'kari@example.com' }),
    }),
    notifyTripStoryRequested: notify,
  });
  return { handler, inserted };
}

test('POST /api/trips crea el viaje como requested y notifica al admin con el owner', async () => {
  const calls = [];
  const { handler, inserted } = handlerWith({ notify: async (payload) => (calls.push(payload), { success: true }) });
  const res = response();
  await handler({ method: 'POST', body: body() }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.trip.storyStatus, 'requested');
  assert.equal(inserted[0].storyStatus, 'requested');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].owner.email, 'kari@example.com');
  assert.equal(String(calls[0].trip._id), res.body.trip.id);
});

test('POST /api/trips ignora baseStoryId/storyStatus enviados por el viajero', async () => {
  const { handler, inserted } = handlerWith({ notify: async () => ({ success: true }) });
  const res = response();
  await handler({ method: 'POST', body: body({ baseStoryId: 'ba-2026', storyStatus: 'ready' }) }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(inserted[0].baseStoryId, null);
  assert.equal(inserted[0].storyStatus, 'requested');
});

test('POST /api/trips no falla si la notificación lanza un error', async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    const { handler } = handlerWith({ notify: async () => { throw new Error('Resend caído'); } });
    const res = response();
    await handler({ method: 'POST', body: body() }, res);
    assert.equal(res.statusCode, 201);
  } finally {
    console.error = originalError;
  }
});
