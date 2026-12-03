import crypto from 'node:crypto';
import { getPlatformConfig } from '../platformConfig.js';
import { FEATURE_FLAGS, isFeatureEnabled } from '../platformFlags.js';
import { getNotificationDeliveriesCollection } from '../platformMongo.js';
import { sendFeedbackNotificationEmail } from '../email/senders/sendFeedbackNotificationEmail.js';
import { sendFeedbackReceivedEmail } from '../email/senders/sendFeedbackReceivedEmail.js';
import { sendStoryRequestEmail } from '../email/senders/sendStoryRequestEmail.js';
import { sendTripReadyEmail } from '../email/senders/sendTripReadyEmail.js';
import { buildStoryBrief, buildStoryPrompt } from '../storyRequests.js';

export const NOTIFICATION_TYPES = Object.freeze({
  NEW_FEEDBACK: 'NEW_FEEDBACK',
  TRIP_STORY_REQUESTED: 'TRIP_STORY_REQUESTED',
  TRIP_STORY_READY: 'TRIP_STORY_READY',
  EMAIL_DELIVERY_FAILED: 'EMAIL_DELIVERY_FAILED',
  UNEXPECTED_ERROR: 'UNEXPECTED_ERROR',
  CRITICAL_ERROR: 'CRITICAL_ERROR',
});

export const NOTIFICATION_CHANNELS = Object.freeze({
  EMAIL: 'email',
  IN_APP: 'in_app',
});

function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function feedbackNotificationKeys(feedbackId) {
  return {
    internal: `feedback:${feedbackId}:internal`,
    user: `feedback:${feedbackId}:user`,
  };
}

async function markDeliveryStarted({ idempotencyKey, type, channel, to, now = new Date().toISOString() }) {
  const deliveries = await getNotificationDeliveriesCollection();
  await deliveries.createIndex({ idempotencyKey: 1 }, { unique: true });

  let result;
  try {
    result = await deliveries.updateOne(
      { idempotencyKey },
      {
        $setOnInsert: {
          idempotencyKey,
          type,
          channel,
          toHash: hash(to),
          status: 'processing',
          createdAt: now,
        },
        $set: { updatedAt: now },
      },
      { upsert: true }
    );
  } catch (error) {
    if (error?.code === 11000) return false;
    throw error;
  }

  return result.upsertedCount === 1;
}

async function markDeliveryResult({ idempotencyKey, result, now = new Date().toISOString() }) {
  const deliveries = await getNotificationDeliveriesCollection();
  await deliveries.updateOne(
    { idempotencyKey },
    {
      $set: {
        status: result.success ? 'sent' : result.skipped ? 'skipped' : 'failed',
        providerMessageId: result.id ?? null,
        error: result.error ?? result.reason ?? null,
        updatedAt: now,
        completedAt: now,
      },
    }
  );
}

async function sendOnce({ idempotencyKey, type, to, send }) {
  const shouldSend = await markDeliveryStarted({ idempotencyKey, type, channel: NOTIFICATION_CHANNELS.EMAIL, to });
  if (!shouldSend) return { success: true, skipped: true, reason: 'DUPLICATE_NOTIFICATION' };

  const result = await send();
  await markDeliveryResult({ idempotencyKey, result });
  return result;
}

export async function notifyNewFeedback({ feedback, user }) {
  const config = getPlatformConfig();
  if (!isFeatureEnabled(FEATURE_FLAGS.FEEDBACK_NOTIFICATIONS, { config })) {
    return { success: true, skipped: true, reason: 'FEEDBACK_NOTIFICATIONS_DISABLED' };
  }

  const keys = feedbackNotificationKeys(feedback.id);
  const results = [];

  if (config.email.feedbackNotificationEmail) {
    results.push(
      await sendOnce({
        idempotencyKey: keys.internal,
        type: NOTIFICATION_TYPES.NEW_FEEDBACK,
        to: config.email.feedbackNotificationEmail,
        send: () =>
          sendFeedbackNotificationEmail({
            to: config.email.feedbackNotificationEmail,
            replyTo: user.email,
            feedback,
            user,
            idempotencyKey: keys.internal,
          }),
      })
    );
  }

  if (user.email) {
    results.push(
      await sendOnce({
        idempotencyKey: keys.user,
        type: NOTIFICATION_TYPES.NEW_FEEDBACK,
        to: user.email,
        send: () =>
          sendFeedbackReceivedEmail({
            email: user.email,
            name: user.displayName,
            idempotencyKey: keys.user,
          }),
      })
    );
  }

  return { success: results.every((result) => result.success || result.skipped), results };
}

export function tripStoryNotificationKeys(tripId) {
  return {
    request: `trip:${tripId}:story-request`,
    // Un aviso por viajero: la clave base `trip:<id>:ready` se completa con el userId.
    ready: (userId) => `trip:${tripId}:ready:${userId}`,
  };
}

/**
 * Correo al admin con el brief + prompt de IA del viaje recién creado.
 * Idempotente por viaje; gated por ENABLE_TRIP_REQUEST_NOTIFICATIONS.
 */
export async function notifyTripStoryRequested(
  { trip, owner },
  { config = getPlatformConfig(), deliver = sendOnce, send = sendStoryRequestEmail } = {},
) {
  if (!isFeatureEnabled(FEATURE_FLAGS.TRIP_REQUEST_NOTIFICATIONS, { config })) {
    return { success: true, skipped: true, reason: 'TRIP_REQUEST_NOTIFICATIONS_DISABLED' };
  }
  const to = config.email.adminNotificationEmail;
  if (!to) return { success: true, skipped: true, reason: 'ADMIN_NOTIFICATION_EMAIL_MISSING' };

  const tripId = String(trip._id);
  const idempotencyKey = tripStoryNotificationKeys(tripId).request;
  const brief = buildStoryBrief(trip, owner);
  const prompt = buildStoryPrompt(brief);
  return deliver({
    idempotencyKey,
    type: NOTIFICATION_TYPES.TRIP_STORY_REQUESTED,
    to,
    send: () => send({ to, brief, prompt, idempotencyKey }),
  });
}

function tripLink(baseUrl, tripId) {
  return baseUrl ? `${baseUrl.replace(/\/+$/, '')}/trips/${encodeURIComponent(tripId)}` : undefined;
}

/** Aviso a cada viajero (members con email) de que su historia está lista. */
export async function notifyTripStoryReady(
  { trip, recipients = [] },
  { config = getPlatformConfig(), deliver = sendOnce, send = sendTripReadyEmail } = {},
) {
  const tripId = String(trip._id);
  const keys = tripStoryNotificationKeys(tripId);
  const destination = typeof trip.destination === 'object' ? trip.destination?.cityName : trip.destination;
  const results = [];

  for (const recipient of recipients) {
    if (!recipient?.email) continue;
    const idempotencyKey = keys.ready(String(recipient.userId ?? recipient.email));
    results.push(
      await deliver({
        idempotencyKey,
        type: NOTIFICATION_TYPES.TRIP_STORY_READY,
        to: recipient.email,
        send: () =>
          send({
            email: recipient.email,
            name: recipient.displayName,
            destination,
            startDate: trip.startDateTime?.slice(0, 10),
            endDate: trip.endDateTime?.slice(0, 10),
            tripUrl: tripLink(config.app.baseUrl, tripId),
            appUrl: config.app.baseUrl || undefined,
            idempotencyKey,
          }),
      }),
    );
  }

  return { success: results.every((result) => result.success || result.skipped), results };
}

/**
 * Alerta de operaciones por un error inesperado (cliente o servidor). La
 * idempotencyKey la arma lib/clientErrors.js con huella + hora, así que
 * sendOnce garantiza como máximo un correo por huella por hora.
 */
export async function notifySystemAlert(
  { idempotencyKey, report },
  { config = getPlatformConfig(), deliver = sendOnce, send } = {},
) {
  if (!isFeatureEnabled(FEATURE_FLAGS.SYSTEM_ALERTS, { config })) {
    return { success: true, skipped: true, reason: 'SYSTEM_ALERTS_DISABLED' };
  }
  const to = config.email.operationsAlertEmail;
  if (!to) return { success: true, skipped: true, reason: 'OPERATIONS_ALERT_EMAIL_MISSING' };
  const sender = send ?? (await import('../email/senders/sendSystemAlertEmail.js')).sendSystemAlertEmail;
  return deliver({
    idempotencyKey,
    type: NOTIFICATION_TYPES.UNEXPECTED_ERROR,
    to,
    send: () => sender({ to, report, appUrl: config.app.baseUrl || undefined, idempotencyKey }),
  });
}

export async function notify(type, payload) {
  if (type === NOTIFICATION_TYPES.NEW_FEEDBACK) {
    return notifyNewFeedback(payload);
  }
  if (type === NOTIFICATION_TYPES.TRIP_STORY_REQUESTED) {
    return notifyTripStoryRequested(payload);
  }
  if (type === NOTIFICATION_TYPES.TRIP_STORY_READY) {
    return notifyTripStoryReady(payload);
  }
  return { success: false, skipped: true, reason: 'NOTIFICATION_TYPE_NOT_IMPLEMENTED' };
}
