import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createRateLimiter,
  errorFingerprint,
  normalizeErrorPath,
  recordError,
  recordServerError,
  sanitizeClientErrorReport,
  systemAlertIdempotencyKey,
} from './clientErrors.js';
import { notifySystemAlert } from './notifications/notificationService.js';
import { buildPlatformConfig } from './platformConfig.js';

const silent = { error() {} };

test('sanitizeClientErrorReport recorta, enmascara emails y descarta campos desconocidos', () => {
  const report = sanitizeClientErrorReport({
    source: 'unhandledrejection',
    name: 'TypeError',
    message: `Falló para kari@example.com ${'x'.repeat(900)}`,
    stack: 'at foo (https://alaia.app/assets/index-AbCd1234.js:1:2)',
    url: 'https://alaia.app/invitations/9f8e7d6c5b4a39281706f5e4d3c2b1a0?email=kari@example.com#x',
    userAgent: 'Mozilla/5.0',
    email: 'kari@example.com',
    cookie: 'secreto',
  });
  assert.equal(report.source, 'unhandledrejection');
  assert.match(report.message, /^Falló para \[email\] x+…$/);
  assert.ok(report.message.length <= 501);
  assert.equal(report.path, '/invitations/:id');
  assert.equal('email' in report, false);
  assert.equal('cookie' in report, false);
});

test('sanitizeClientErrorReport exige mensaje y no deja al cliente hacerse pasar por "server"', () => {
  assert.equal(sanitizeClientErrorReport(null), null);
  assert.equal(sanitizeClientErrorReport({ message: '   ' }), null);
  assert.equal(sanitizeClientErrorReport([]), null);
  assert.equal(sanitizeClientErrorReport({ message: 'x', source: 'server' }).source, 'window');
});

test('normalizeErrorPath deja solo el pathname con ids reemplazados', () => {
  assert.equal(normalizeErrorPath('/trips/64b7f0c2a1b2c3d4e5f60718/story?x=1'), '/trips/:id/story');
  assert.equal(normalizeErrorPath('/experience'), '/experience');
  assert.equal(normalizeErrorPath(42), null);
});

test('errorFingerprint es estable ante números, línea/columna y hash de build', () => {
  const a = errorFingerprint({
    source: 'window',
    name: 'TypeError',
    message: 'Item 12 falló',
    stack: 'TypeError: x\n    at render (https://a/assets/index-AbCd1234.js:10:20)',
  });
  const b = errorFingerprint({
    source: 'window',
    name: 'TypeError',
    message: 'Item 99 falló',
    stack: 'TypeError: x\n    at render (https://a/assets/index-ZzZz9876.js:11:3)',
  });
  const other = errorFingerprint({ source: 'route', name: 'TypeError', message: 'Item 1 falló', stack: '' });
  assert.equal(a, b);
  assert.notEqual(a, other);
  assert.match(a, /^[0-9a-f]{16}$/);
});

test('createRateLimiter permite max por ventana y por clave', () => {
  const allow = createRateLimiter({ max: 2, windowMs: 1000 });
  assert.equal(allow('ip-1', 0), true);
  assert.equal(allow('ip-1', 10), true);
  assert.equal(allow('ip-1', 20), false);
  assert.equal(allow('ip-2', 20), true);
  assert.equal(allow('ip-1', 1000), true);
});

test('systemAlertIdempotencyKey agrupa por huella y hora', () => {
  const t = Date.parse('2026-12-03T14:05:00Z');
  assert.equal(systemAlertIdempotencyKey('abc', t), 'system-alert:abc:2026-12-03T14');
  assert.equal(systemAlertIdempotencyKey('abc', t + 50 * 60_000), 'system-alert:abc:2026-12-03T14');
  assert.notEqual(systemAlertIdempotencyKey('abc', t + 60 * 60_000), 'system-alert:abc:2026-12-03T14');
});

function deps({ alerts = true, inserted = [], notified = [] } = {}) {
  const config = buildPlatformConfig({
    ENABLE_SYSTEM_ALERTS: alerts ? 'true' : 'false',
    OPERATIONS_ALERT_EMAIL: 'ops@example.com',
  });
  return {
    isPlatformMongoConfigured: () => true,
    getClientErrorsCollection: async () => ({ insertOne: async (doc) => inserted.push(doc) }),
    getPlatformConfig: () => config,
    notifySystemAlert: async (input) => {
      notified.push(input);
      return { success: true };
    },
  };
}

test('recordError guarda con createdAt Date y userId, y alerta con clave por huella+hora', async () => {
  const inserted = [];
  const notified = [];
  const now = Date.parse('2026-12-03T14:05:00Z');
  const report = sanitizeClientErrorReport({ message: 'boom', source: 'route', path: '/trips' });
  const result = await recordError(report, { userId: 'u1', now, logger: silent, ...deps({ inserted, notified }) });

  assert.equal(result.recorded, true);
  assert.ok(inserted[0].createdAt instanceof Date);
  assert.equal(inserted[0].userId, 'u1');
  assert.equal(inserted[0].fingerprint, result.fingerprint);
  assert.equal(notified[0].idempotencyKey, `system-alert:${result.fingerprint}:2026-12-03T14`);
});

test('recordError no alerta con ENABLE_SYSTEM_ALERTS apagado y nunca lanza', async () => {
  const notified = [];
  await recordError({ source: 'window', message: 'x' }, { logger: silent, ...deps({ alerts: false, notified }) });
  assert.equal(notified.length, 0);

  const failing = {
    ...deps(),
    getClientErrorsCollection: async () => {
      throw new Error('Mongo caído');
    },
  };
  const result = await recordError({ source: 'window', message: 'x' }, { logger: silent, ...failing });
  assert.deepEqual(result, { recorded: false, reason: 'RECORD_FAILED' });

  const noMongo = await recordError({ source: 'window', message: 'x' }, {
    logger: silent,
    ...deps(),
    isPlatformMongoConfigured: () => false,
  });
  assert.equal(noMongo.reason, 'MONGO_NOT_CONFIGURED');
});

test('recordServerError guarda source server sin datos personales en el mensaje', async () => {
  const inserted = [];
  await recordServerError(
    Object.assign(new Error('E11000 duplicate key { email: "kari@example.com" }'), { name: 'MongoServerError' }),
    { logger: silent, ...deps({ inserted }) },
  );
  assert.equal(inserted[0].source, 'server');
  assert.equal(inserted[0].name, 'MongoServerError');
  assert.doesNotMatch(inserted[0].message, /kari@example\.com/);
});

test('notifySystemAlert respeta flag y email, y usa la idempotencia de sendOnce', async () => {
  const config = (env) => buildPlatformConfig(env);
  const off = await notifySystemAlert({ idempotencyKey: 'k', report: {} }, { config: config({}) });
  assert.equal(off.reason, 'SYSTEM_ALERTS_DISABLED');
  const missing = await notifySystemAlert(
    { idempotencyKey: 'k', report: {} },
    { config: config({ ENABLE_SYSTEM_ALERTS: 'true' }) },
  );
  assert.equal(missing.reason, 'OPERATIONS_ALERT_EMAIL_MISSING');

  const delivered = [];
  const sent = [];
  await notifySystemAlert(
    { idempotencyKey: 'system-alert:abc:2026-12-03T14', report: { source: 'window', message: 'boom' } },
    {
      config: config({ ENABLE_SYSTEM_ALERTS: 'true', OPERATIONS_ALERT_EMAIL: 'ops@example.com' }),
      deliver: async (input) => {
        delivered.push(input);
        return input.send();
      },
      send: async (input) => {
        sent.push(input);
        return { success: true };
      },
    },
  );
  assert.equal(delivered[0].idempotencyKey, 'system-alert:abc:2026-12-03T14');
  assert.equal(delivered[0].type, 'UNEXPECTED_ERROR');
  assert.equal(sent[0].to, 'ops@example.com');
});
