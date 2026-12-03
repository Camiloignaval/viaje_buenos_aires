import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import { companionDeliveryKey, runCompanionDispatch, sendPushToUser } from './platformPush.js';

const BA = 'America/Argentina/Buenos_Aires';
// 12:00 UTC = 09:00 en Buenos Aires: dentro de la ventana local.
const MORNING = new Date('2026-07-16T12:00:00Z');
const NIGHT = new Date('2026-07-16T03:00:00Z'); // 00:00 en Buenos Aires

const sameId = (a, b) => String(a) === String(b);

function fakeDb({ trips = [], users = [], subscriptions = [] } = {}) {
  const deliveries = new Map();
  const subs = subscriptions.map((sub) => ({ revokedAt: null, ...sub }));
  return {
    subs,
    deliveries,
    collections: {
      trips: {
        find: (filter) => ({
          toArray: async () => trips.filter((trip) =>
            trip.status !== filter.status.$ne
            && trip.startDateTime <= filter.startDateTime.$lte
            && trip.endDateTime >= filter.endDateTime.$gte),
        }),
      },
      users: {
        find: (filter) => ({ toArray: async () => users.filter((user) => filter._id.$in.some((id) => sameId(id, user._id))) }),
      },
      subscriptions: {
        find: (filter) => ({ toArray: async () => subs.filter((sub) => sameId(sub.userId, filter.userId) && sub.revokedAt === null) }),
        countDocuments: async (filter) => subs.filter((sub) => sameId(sub.userId, filter.userId) && sub.revokedAt === null).length,
        updateOne: async () => ({}),
        deleteOne: async (filter) => {
          const index = subs.findIndex((sub) => sameId(sub._id, filter._id));
          if (index >= 0) subs.splice(index, 1);
          return { deletedCount: index >= 0 ? 1 : 0 };
        },
      },
      deliveries: {
        createIndex: async () => {},
        updateOne: async (filter, update, options = {}) => {
          const existing = deliveries.get(filter.idempotencyKey);
          if (!existing && options.upsert) {
            deliveries.set(filter.idempotencyKey, { ...update.$setOnInsert, ...update.$set });
            return { upsertedCount: 1 };
          }
          if (existing) Object.assign(existing, update.$set ?? {});
          return { upsertedCount: 0 };
        },
        deleteOne: async (filter) => { deliveries.delete(filter.idempotencyKey); },
      },
    },
  };
}

const owner = { _id: new ObjectId(), pushPreferences: { enabled: true } };
const partner = { _id: new ObjectId(), pushPreferences: { enabled: true, duringTrip: false } };
const silent = { _id: new ObjectId() }; // nunca aceptó el acompañamiento

function baTrip(overrides = {}) {
  return {
    _id: new ObjectId(),
    status: 'active',
    baseStoryId: 'ba-2026',
    destination: { timezone: BA },
    startDateTime: '2026-07-15T09:00',
    endDateTime: '2026-07-18T22:00',
    members: [{ userId: owner._id }, { userId: partner._id }, { userId: silent._id }],
    ...overrides,
  };
}

function device(user, extra = {}) {
  return { _id: new ObjectId(), userId: user._id, endpoint: `https://push.example.test/${user._id}`, p256dh: 'p', auth: 'a', ...extra };
}

test('runCompanionDispatch envía un push tranquilo solo a quien optó y tiene dispositivo', async () => {
  const trip = baTrip();
  const db = fakeDb({ trips: [trip], users: [owner, partner, silent], subscriptions: [device(owner), device(partner), device(silent)] });
  const sent = [];
  const summary = await runCompanionDispatch({
    now: MORNING,
    collections: db.collections,
    configure: () => {},
    send: async (subscription, payload, options) => { sent.push({ subscription, payload: JSON.parse(payload), options }); },
  });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].subscription.endpoint, `https://push.example.test/${owner._id}`);
  assert.deepEqual(sent[0].payload, { title: 'Alaia', body: 'Hay una página nueva para hoy. Pueden leerla cuando quieran.', path: `/trips/${trip._id}` });
  assert.equal(sent[0].options.urgency, 'low');
  assert.equal(summary.sent, 1);
  const key = companionDeliveryKey({ tripId: String(trip._id), userId: String(owner._id), date: '2026-07-16' });
  assert.equal(db.deliveries.get(key).status, 'sent');
  assert.equal(db.deliveries.get(key).channel, 'push');
});

test('runCompanionDispatch es idempotente: como máximo un push por persona, viaje y día', async () => {
  const db = fakeDb({ trips: [baTrip()], users: [owner], subscriptions: [device(owner)] });
  let calls = 0;
  const options = { collections: db.collections, configure: () => {}, send: async () => { calls += 1; } };
  await runCompanionDispatch({ ...options, now: MORNING });
  const again = await runCompanionDispatch({ ...options, now: new Date('2026-07-16T18:00:00Z') });
  assert.equal(calls, 1);
  assert.equal(again.duplicates, 1);
});

test('runCompanionDispatch respeta la ventana local, archivados y viajes terminados', async () => {
  const db = fakeDb({
    trips: [
      baTrip(),
      baTrip({ status: 'archived' }),
      baTrip({ startDateTime: '2026-06-01T09:00', endDateTime: '2026-06-05T22:00' }),
    ],
    users: [owner],
    subscriptions: [device(owner)],
  });
  let calls = 0;
  const night = await runCompanionDispatch({ now: NIGHT, collections: db.collections, configure: () => {}, send: async () => { calls += 1; } });
  assert.equal(calls, 0);
  assert.equal(night.outsideWindow, 1);
  const morning = await runCompanionDispatch({ now: MORNING, collections: db.collections, configure: () => {}, send: async () => { calls += 1; } });
  assert.equal(morning.trips, 1);
  assert.equal(calls, 1);
});

test('runCompanionDispatch: después del regreso solo el aviso del día siguiente', async () => {
  const trip = baTrip({ startDateTime: '2026-07-10T09:00', endDateTime: '2026-07-15T22:00' });
  const db = fakeDb({ trips: [trip], users: [owner], subscriptions: [device(owner)] });
  const bodies = [];
  const send = async (_sub, payload) => { bodies.push(JSON.parse(payload).body); };
  await runCompanionDispatch({ now: MORNING, collections: db.collections, configure: () => {}, send }); // 16/7: día siguiente
  await runCompanionDispatch({ now: new Date('2026-07-17T12:00:00Z'), collections: db.collections, configure: () => {}, send });
  assert.deepEqual(bodies, ['El libro de su viaje quedó abierto. Pueden volver a él cuando quieran.']);
});

test('suscripciones vencidas (410) se borran', async () => {
  const gone = device(owner, { endpoint: 'https://push.example.test/vencida' });
  const db = fakeDb({ trips: [baTrip()], users: [owner], subscriptions: [gone, device(owner)] });
  const summary = await runCompanionDispatch({
    now: MORNING,
    collections: db.collections,
    configure: () => {},
    send: async (subscription) => {
      if (subscription.endpoint === gone.endpoint) throw Object.assign(new Error('Gone'), { statusCode: 410 });
    },
  });
  assert.equal(summary.expired, 1);
  assert.equal(summary.sent, 1);
  assert.equal(db.subs.some((sub) => sameId(sub._id, gone._id)), false);
});

test('sendPushToUser: un error que no es 404/410 no borra la suscripción', async () => {
  const db = fakeDb({ subscriptions: [device(owner)] });
  const result = await sendPushToUser({
    userId: String(owner._id),
    payload: { title: 'Alaia', body: 'x', path: '/trips' },
    collections: { subscriptions: db.collections.subscriptions },
    configure: () => {},
    send: async () => { throw Object.assign(new Error('boom'), { statusCode: 500 }); },
  });
  assert.deepEqual(result, { attempted: 1, delivered: 0, expired: 0 });
  assert.equal(db.subs.length, 1);
});

test('runCompanionDispatch libera la clave si falta la configuración VAPID', async () => {
  const db = fakeDb({ trips: [baTrip()], users: [owner], subscriptions: [device(owner)] });
  await assert.rejects(
    runCompanionDispatch({ now: MORNING, collections: db.collections, configure: () => { throw new Error('VAPID_PRIVATE_KEY'); }, send: async () => {} }),
    /VAPID_PRIVATE_KEY/,
  );
  assert.equal(db.deliveries.size, 0);
});
