import assert from 'node:assert/strict';
import test from 'node:test';
import {
  feedbackNotificationKeys,
  NOTIFICATION_TYPES,
  NOTIFICATION_CHANNELS,
  notifyTripStoryReady,
  notifyTripStoryRequested,
  tripStoryNotificationKeys,
} from './notificationService.js';
import { buildPlatformConfig } from '../platformConfig.js';

test('feedbackNotificationKeys separa confirmación interna y usuario', () => {
  assert.deepEqual(feedbackNotificationKeys('abc'), {
    internal: 'feedback:abc:internal',
    user: 'feedback:abc:user',
  });
});

test('NotificationService expone contratos mínimos extensibles', () => {
  assert.equal(NOTIFICATION_TYPES.NEW_FEEDBACK, 'NEW_FEEDBACK');
  assert.equal(NOTIFICATION_CHANNELS.EMAIL, 'email');
  assert.equal(NOTIFICATION_CHANNELS.IN_APP, 'in_app');
});

const TRIP = {
  _id: 'trip123',
  title: 'Lisboa con Kari',
  destination: { cityName: 'Lisboa', countryName: 'Portugal', countryCode: 'PT', timezone: 'Europe/Lisbon' },
  startDateTime: '2027-03-01T10:00',
  endDateTime: '2027-03-03T18:00',
  expectedTravelers: 2,
  travelCompanions: 'partner',
};

function testConfig({ adminEmail = 'admin@example.com', enabled = true } = {}) {
  return {
    app: { baseUrl: 'https://alaia.cl' },
    email: { adminNotificationEmail: adminEmail },
    flags: { enableTripRequestNotifications: enabled },
  };
}

const passthrough = async ({ send }) => send();

test('tripStoryNotificationKeys usa claves estables por viaje', () => {
  const keys = tripStoryNotificationKeys('abc');
  assert.equal(keys.request, 'trip:abc:story-request');
  assert.equal(keys.ready('u1'), 'trip:abc:ready:u1');
});

test('notifyTripStoryRequested envía brief + prompt al admin con clave idempotente', async () => {
  const deliveries = [];
  let sent;
  const result = await notifyTripStoryRequested(
    { trip: TRIP, owner: { displayName: 'Camilo', email: 'c@example.com' } },
    {
      config: testConfig(),
      deliver: async (input) => {
        deliveries.push(input);
        return input.send();
      },
      send: async (input) => {
        sent = input;
        return { success: true, id: 'email_1' };
      },
    },
  );
  assert.equal(result.success, true);
  assert.equal(deliveries[0].idempotencyKey, 'trip:trip123:story-request');
  assert.equal(deliveries[0].type, NOTIFICATION_TYPES.TRIP_STORY_REQUESTED);
  assert.equal(sent.to, 'admin@example.com');
  assert.equal(sent.brief.json.owner.email, 'c@example.com');
  assert.match(sent.prompt, /story-trip123/);
});

test('notifyTripStoryRequested respeta el flag y la falta de ADMIN_NOTIFICATION_EMAIL', async () => {
  const send = async () => assert.fail('no debería enviar');
  const disabled = await notifyTripStoryRequested({ trip: TRIP }, { config: testConfig({ enabled: false }), deliver: passthrough, send });
  assert.equal(disabled.reason, 'TRIP_REQUEST_NOTIFICATIONS_DISABLED');
  const missing = await notifyTripStoryRequested({ trip: TRIP }, { config: testConfig({ adminEmail: '' }), deliver: passthrough, send });
  assert.equal(missing.reason, 'ADMIN_NOTIFICATION_EMAIL_MISSING');
});

test('notifyTripStoryReady avisa a cada viajero con email, una vez por persona', async () => {
  const sent = [];
  const result = await notifyTripStoryReady(
    { trip: TRIP, recipients: [{ userId: 'u1', email: 'kari@example.com', displayName: 'Kari' }, { userId: 'u2' }] },
    {
      config: testConfig(),
      deliver: async (input) => {
        assert.equal(input.idempotencyKey, 'trip:trip123:ready:u1');
        return input.send();
      },
      send: async (input) => {
        sent.push(input);
        return { success: true };
      },
    },
  );
  assert.equal(result.success, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].destination, 'Lisboa');
  assert.equal(sent[0].startDate, '2027-03-01');
  assert.equal(sent[0].tripUrl, 'https://alaia.cl/trips/trip123');
});

test('ENABLE_TRIP_REQUEST_NOTIFICATIONS es true por defecto; ADMIN_EMAILS se normaliza', () => {
  assert.equal(buildPlatformConfig({}).flags.enableTripRequestNotifications, true);
  assert.equal(buildPlatformConfig({ ENABLE_TRIP_REQUEST_NOTIFICATIONS: 'false' }).flags.enableTripRequestNotifications, false);
  const config = buildPlatformConfig({ ADMIN_EMAILS: ' A@x.com, ,b@y.com ', ADMIN_API_TOKEN: 'tok' });
  assert.deepEqual(config.admin.emails, ['a@x.com', 'b@y.com']);
  assert.equal(config.admin.apiToken, 'tok');
});
