import crypto from 'node:crypto';
import webpush from 'web-push';
import { requireUser } from './platformAuth.js';
import { getPlatformConfig, requireConfigValue } from './platformConfig.js';
import { ConfigurationError, RateLimitError, ValidationError } from './platformErrors.js';
import { companionEventForTrip, isWithinSendWindow } from './companionEngine.js';
import {
  getNotificationDeliveriesCollection,
  getPushEventsCollection,
  getPushSubscriptionsCollection,
  getTripsCollection,
  getUsersCollection,
  toObjectId,
} from './platformMongo.js';

const TEST_LIMIT = 3;
const TEST_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_ENDPOINT_LENGTH = 2048;
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export const DEFAULT_PUSH_PREFERENCES = Object.freeze({
  enabled: false,
  beforeTrip: true,
  duringTrip: true,
  afterTrip: true,
  futureMemories: false,
});

export const TEST_PUSH_PAYLOAD = Object.freeze({
  title: 'Alaia está contigo',
  body: 'Cuando haya algo que merezca quedarse, sabremos cómo encontrarte.',
  path: '/trips',
});

function endpointHash(endpoint) {
  return crypto.createHash('sha256').update(endpoint).digest('hex');
}

function nowIso(now = new Date()) {
  return now.toISOString();
}

export function parsePushSubscription(value) {
  if (!value || typeof value !== 'object') throw new ValidationError('La suscripción no es válida.');
  const endpoint = String(value.endpoint ?? '');
  const keys = value.keys;
  if (endpoint.length > MAX_ENDPOINT_LENGTH || !/^https:\/\//i.test(endpoint)) {
    throw new ValidationError('La suscripción no es válida.');
  }
  if (!keys || typeof keys !== 'object' || !BASE64URL.test(String(keys.p256dh ?? '')) || !BASE64URL.test(String(keys.auth ?? ''))) {
    throw new ValidationError('La suscripción no es válida.');
  }
  return { endpoint, keys: { p256dh: String(keys.p256dh), auth: String(keys.auth) } };
}

export function getPushPublicKey(config = getPlatformConfig()) {
  return requireConfigValue(config.push.vapidPublicKey, 'VAPID_PUBLIC_KEY');
}

function configureWebPush(config = getPlatformConfig()) {
  const publicKey = getPushPublicKey(config);
  const privateKey = requireConfigValue(config.push.vapidPrivateKey, 'VAPID_PRIVATE_KEY');
  const subject = requireConfigValue(config.push.vapidSubject, 'VAPID_SUBJECT');
  webpush.setVapidDetails(subject, publicKey, privateKey);
}

let indexesEnsured = false;
export async function ensurePushIndexes(subscriptions) {
  if (indexesEnsured || typeof subscriptions.createIndex !== 'function') return;
  await subscriptions.createIndex({ endpointHash: 1 }, { unique: true });
  await subscriptions.createIndex({ userId: 1, revokedAt: 1 });
  indexesEnsured = true;
}

export async function savePushSubscription({ userId, subscription, capabilities = {}, collections = {}, now = new Date() }) {
  const parsed = parsePushSubscription(subscription);
  const subscriptions = collections.subscriptions ?? (await getPushSubscriptionsCollection());
  await ensurePushIndexes(subscriptions);
  const timestamp = nowIso(now);
  await subscriptions.updateOne(
    { endpointHash: endpointHash(parsed.endpoint) },
    {
      $set: {
        userId: toObjectId(userId, 'userId'),
        endpoint: parsed.endpoint,
        endpointHash: endpointHash(parsed.endpoint),
        p256dh: parsed.keys.p256dh,
        auth: parsed.keys.auth,
        capabilities: {
          pushManager: capabilities.pushManager === true,
          notifications: capabilities.notifications === true,
          standalone: capabilities.standalone === true,
        },
        updatedAt: timestamp,
        revokedAt: null,
        failureCount: 0,
      },
      $setOnInsert: { createdAt: timestamp, lastSuccessfulPushAt: null },
    },
    { upsert: true },
  );
  return { active: true };
}

export async function revokePushSubscription({ userId, subscription, collections = {}, now = new Date() }) {
  const parsed = parsePushSubscription(subscription);
  const subscriptions = collections.subscriptions ?? (await getPushSubscriptionsCollection());
  const result = await subscriptions.updateOne(
    { userId: toObjectId(userId, 'userId'), endpointHash: endpointHash(parsed.endpoint), revokedAt: null },
    { $set: { revokedAt: nowIso(now), updatedAt: nowIso(now) } },
  );
  return { active: false, removed: result.modifiedCount === 1 };
}

export function normalizePushPreferences(value) {
  const input = value && typeof value === 'object' ? value : {};
  return {
    enabled: input.enabled === true,
    beforeTrip: input.beforeTrip !== false,
    duringTrip: input.duringTrip !== false,
    afterTrip: input.afterTrip !== false,
    futureMemories: input.futureMemories === true,
  };
}

export async function getPushPreferences({ userId, collections = {} }) {
  const users = collections.users ?? (await getUsersCollection());
  const user = await users.findOne({ _id: toObjectId(userId, 'userId') }, { projection: { pushPreferences: 1 } });
  return normalizePushPreferences(user?.pushPreferences ?? DEFAULT_PUSH_PREFERENCES);
}

export async function setPushPreferences({ userId, preferences, collections = {}, now = new Date() }) {
  const users = collections.users ?? (await getUsersCollection());
  const next = normalizePushPreferences(preferences);
  await users.updateOne(
    { _id: toObjectId(userId, 'userId') },
    { $set: { pushPreferences: next, pushPreferencesUpdatedAt: nowIso(now) } },
  );
  return next;
}

// 404/410: el proveedor dice que la suscripción ya no existe (permiso quitado,
// navegador reinstalado). Se borra: guardar un endpoint muerto no sirve de nada.
async function registerFailure(subscriptions, subscription, error, now) {
  const statusCode = Number(error?.statusCode);
  if (statusCode === 404 || statusCode === 410) {
    await subscriptions.deleteOne({ _id: subscription._id });
    return { expired: true };
  }
  await subscriptions.updateOne(
    { _id: subscription._id },
    { $inc: { failureCount: 1 }, $set: { updatedAt: nowIso(now) } },
  );
  return { expired: false };
}

export async function sendPushToUser({
  userId,
  payload,
  collections = {},
  now = new Date(),
  send = webpush.sendNotification,
  configure = configureWebPush,
  options = { TTL: 60 },
}) {
  configure();
  const subscriptions = collections.subscriptions ?? (await getPushSubscriptionsCollection());
  const active = await subscriptions.find({ userId: toObjectId(userId, 'userId'), revokedAt: null }).toArray();
  const results = await Promise.all(active.map(async (subscription) => {
    try {
      await send({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, JSON.stringify(payload), options);
      await subscriptions.updateOne({ _id: subscription._id }, { $set: { lastSuccessfulPushAt: nowIso(now), updatedAt: nowIso(now), failureCount: 0 } });
      return { ok: true };
    } catch (error) {
      const failure = await registerFailure(subscriptions, subscription, error, now);
      return { ok: false, expired: failure.expired };
    }
  }));
  return {
    attempted: active.length,
    delivered: results.filter((result) => result.ok).length,
    expired: results.filter((result) => result.expired).length,
  };
}

// --- Acompañamiento programado (cron) ---------------------------------------

export const COMPANION_PUSH_TYPE = 'COMPANION_PUSH';
// Un mensaje del día deja de tener sentido al día siguiente: que el proveedor
// lo descarte si el dispositivo no aparece en unas horas. Urgencia baja: no
// despierta al teléfono para esto.
const COMPANION_PUSH_OPTIONS = Object.freeze({ TTL: 6 * 60 * 60, urgency: 'low' });
// Margen de días para traer candidatos (víspera y día después + zonas horarias).
const CANDIDATE_MARGIN_DAYS = 2;

/** Una clave por persona, viaje y día local: como máximo un push diario. */
export function companionDeliveryKey({ tripId, userId, date }) {
  return `push:companion:${tripId}:${userId}:${date}`;
}

function shiftIsoDate(now, days) {
  const value = new Date(now.getTime());
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

let deliveryIndexEnsured = false;
async function claimDelivery(deliveries, { idempotencyKey, userId, eventType, now }) {
  if (!deliveryIndexEnsured && typeof deliveries.createIndex === 'function') {
    await deliveries.createIndex({ idempotencyKey: 1 }, { unique: true });
    deliveryIndexEnsured = true;
  }
  try {
    const result = await deliveries.updateOne(
      { idempotencyKey },
      {
        $setOnInsert: {
          idempotencyKey,
          type: COMPANION_PUSH_TYPE,
          channel: 'push',
          eventType,
          toHash: crypto.createHash('sha256').update(String(userId)).digest('hex'),
          status: 'processing',
          createdAt: nowIso(now),
        },
      },
      { upsert: true },
    );
    return result.upsertedCount === 1;
  } catch (error) {
    if (error?.code === 11000) return false;
    throw error;
  }
}

async function completeDelivery(deliveries, { idempotencyKey, result, now }) {
  const status = result.delivered > 0 ? 'sent' : result.attempted === 0 ? 'skipped' : 'failed';
  await deliveries.updateOne(
    { idempotencyKey },
    { $set: { status, attempted: result.attempted, delivered: result.delivered, updatedAt: nowIso(now), completedAt: nowIso(now) } },
  );
}

/**
 * Recorre los viajes activos cercanos a hoy y envía, a cada miembro que optó
 * por el acompañamiento y tiene un dispositivo suscrito, como máximo un push
 * por viaje y día local. Idempotente vía `notificationDeliveries`: correrlo
 * varias veces en el mismo día no repite mensajes.
 */
export async function runCompanionDispatch({
  now = new Date(),
  collections = {},
  send = webpush.sendNotification,
  configure = configureWebPush,
  selectEvent,
} = {}) {
  const pickEvent = selectEvent ?? companionEventForTrip;
  const trips = collections.trips ?? (await getTripsCollection());
  const users = collections.users ?? (await getUsersCollection());
  const subscriptions = collections.subscriptions ?? (await getPushSubscriptionsCollection());
  const deliveries = collections.deliveries ?? (await getNotificationDeliveriesCollection());

  const summary = { trips: 0, outsideWindow: 0, candidates: 0, duplicates: 0, sent: 0, failed: 0, expired: 0 };
  const candidates = await trips
    .find(
      {
        status: { $ne: 'archived' },
        startDateTime: { $lte: `${shiftIsoDate(now, CANDIDATE_MARGIN_DAYS)}T23:59` },
        endDateTime: { $gte: shiftIsoDate(now, -CANDIDATE_MARGIN_DAYS) },
      },
      { projection: { _id: 1, startDateTime: 1, endDateTime: 1, destination: 1, status: 1, members: 1, baseStoryId: 1 } },
    )
    .toArray();

  let configured = false;
  const configureOnce = () => {
    if (!configured) configure();
    configured = true;
  };

  for (const trip of candidates) {
    summary.trips += 1;
    const timeZone = trip.destination?.timezone;
    if (!timeZone || !isWithinSendWindow(now, timeZone)) {
      summary.outsideWindow += 1;
      continue;
    }
    const tripId = String(trip._id);
    const memberIds = (trip.members ?? []).map((member) => member.userId).filter(Boolean);
    if (memberIds.length === 0) continue;

    const people = await users.find({ _id: { $in: memberIds } }, { projection: { pushPreferences: 1 } }).toArray();
    for (const person of people) {
      const userId = String(person._id);
      const preferences = normalizePushPreferences(person.pushPreferences);
      const event = pickEvent({ trip: { ...trip, id: tripId }, preferences, now, timeZone });
      if (!event) continue;
      // Sin dispositivo suscrito no se gasta la clave del día.
      const devices = await subscriptions.countDocuments({ userId: person._id, revokedAt: null });
      if (devices === 0) continue;
      summary.candidates += 1;

      const idempotencyKey = companionDeliveryKey({ tripId, userId, date: event.date });
      if (!(await claimDelivery(deliveries, { idempotencyKey, userId, eventType: event.type, now }))) {
        summary.duplicates += 1;
        continue;
      }
      let result;
      try {
        result = await sendPushToUser({
          userId,
          payload: { title: event.title, body: event.body, path: event.path },
          collections: { subscriptions },
          now,
          send,
          configure: configureOnce,
          options: COMPANION_PUSH_OPTIONS,
        });
      } catch (error) {
        // Configuración VAPID ausente u otro error: liberar la clave para un reintento.
        await deliveries.deleteOne({ idempotencyKey });
        throw error;
      }
      await completeDelivery(deliveries, { idempotencyKey, result, now });
      summary.expired += result.expired ?? 0;
      if (result.delivered > 0) summary.sent += 1;
      else summary.failed += 1;
    }
  }
  return summary;
}

export async function sendTestPush({ user, collections = {}, now = new Date(), send } = {}) {
  if (!user?.userId) throw new ValidationError('Inicia sesión para continuar.');
  const subscriptions = collections.subscriptions ?? (await getPushSubscriptionsCollection());
  const events = collections.events ?? (await getPushEventsCollection());
  const since = new Date(now.getTime() - TEST_WINDOW_MS).toISOString();
  const sent = await events.countDocuments({ userId: toObjectId(user.userId, 'userId'), type: 'test', createdAt: { $gte: since } });
  if (sent >= TEST_LIMIT) throw new RateLimitError('Ya enviaste suficientes pruebas hoy.');
  const result = await sendPushToUser({ userId: user.userId, payload: TEST_PUSH_PAYLOAD, collections, now, send });
  if (result.attempted) await events.insertOne({ userId: toObjectId(user.userId, 'userId'), type: 'test', createdAt: nowIso(now), attempted: result.attempted, delivered: result.delivered });
  return result;
}

export async function requirePushUser(req, res) {
  return requireUser(req, res);
}
