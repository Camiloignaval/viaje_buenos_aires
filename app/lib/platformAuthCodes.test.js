import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_CODE_LENGTH,
  authCodeExpiresAt,
  authCodeExpiresAtMs,
  authCodeNotExpiredFilter,
  deliverAuthCode,
  evaluateAuthCodeRequest,
  generateAuthCode,
  hashAuthCode,
  normalizeEmail,
  verifyAuthCodeHash,
} from './platformAuthCodes.js';
import { EmailDeliveryError, ValidationError } from './platformErrors.js';

const silentLogger = { info() {}, error() {} };

test('normalizeEmail lanza ValidationError (400)', () => {
  assert.throws(() => normalizeEmail('kari'), ValidationError);
});

test('evaluateAuthCodeRequest: cooldown de 60 s solo con código pendiente', () => {
  const now = Date.parse('2026-12-02T12:00:30Z');
  const existing = { createdAt: '2026-12-02T12:00:00.000Z', consumedAt: null };
  assert.equal(evaluateAuthCodeRequest(existing, { now }).reason, 'cooldown');
  assert.equal(evaluateAuthCodeRequest({ ...existing, consumedAt: '2026-12-02T12:00:10.000Z' }, { now }).allowed, true);
  assert.equal(evaluateAuthCodeRequest(null, { now }).sendCount, 1);
});

test('evaluateAuthCodeRequest: máximo 5 envíos por hora', () => {
  const now = Date.parse('2026-12-02T12:30:00Z');
  const base = { createdAt: '2026-12-02T12:20:00.000Z', consumedAt: null, sendWindowStartedAt: '2026-12-02T12:00:00.000Z' };
  assert.deepEqual(evaluateAuthCodeRequest({ ...base, sendCount: 4 }, { now }), {
    allowed: true,
    sendWindowStartedAt: '2026-12-02T12:00:00.000Z',
    sendCount: 5,
  });
  assert.equal(evaluateAuthCodeRequest({ ...base, sendCount: 5 }, { now }).reason, 'hourly_limit');
  const later = Date.parse('2026-12-02T13:00:01Z');
  assert.equal(evaluateAuthCodeRequest({ ...base, sendCount: 5 }, { now: later }).sendCount, 1);
});

test('deliverAuthCode envía directo si ENABLE_TRANSACTIONAL_EMAILS está apagado', async () => {
  const calls = [];
  const result = await deliverAuthCode('kari@example.com', '123456', {
    config: { email: { resendApiKey: 're_x' } },
    sendVerifyEmail: async () => ({ success: false, skipped: true, reason: 'TRANSACTIONAL_EMAILS_DISABLED' }),
    sendAuthCodeEmailDirect: async (payload) => {
      calls.push(payload);
      return { success: true };
    },
    logger: silentLogger,
  });
  assert.equal(result.delivery, 'resend');
  assert.deepEqual(calls, [{ email: 'kari@example.com', code: '123456' }]);
});

test('deliverAuthCode no filtra el error del proveedor', async () => {
  await assert.rejects(
    deliverAuthCode('kari@example.com', '123456', {
      config: { email: { resendApiKey: 're_x' } },
      sendVerifyEmail: async () => ({ success: false, error: 'API key xyz inválida' }),
      logger: silentLogger,
    }),
    (error) => error instanceof EmailDeliveryError && !error.safeMessage.includes('xyz'),
  );
});

test('deliverAuthCode nunca imprime el código en producción aunque delivery=console', async () => {
  const logged = [];
  await assert.rejects(
    deliverAuthCode('kari@example.com', '123456', {
      config: { email: { resendApiKey: '' } },
      env: { NODE_ENV: 'production', ALAIA_AUTH_CODE_DELIVERY: 'console' },
      logger: { info: (...args) => logged.push(args), error() {} },
    }),
    /proveedor de email/,
  );
  assert.equal(logged.length, 0);
});

test('deliverAuthCode muestra el código en consola fuera de producción', async () => {
  const logged = [];
  const result = await deliverAuthCode('kari@example.com', '123456', {
    config: { email: { resendApiKey: '' } },
    env: { NODE_ENV: 'development' },
    logger: { info: (message) => logged.push(message), error() {} },
  });
  assert.equal(result.delivery, 'console');
  assert.match(logged[0], /123456/);
});

test('normalizeEmail normaliza emails válidos', () => {
  assert.equal(normalizeEmail('  Kari@Example.COM  '), 'kari@example.com');
});

test('normalizeEmail rechaza emails inválidos', () => {
  assert.throws(() => normalizeEmail('kari'), /Email inválido/);
});

test('generateAuthCode crea códigos numéricos de seis dígitos', () => {
  const code = generateAuthCode();

  assert.equal(code.length, AUTH_CODE_LENGTH);
  assert.match(code, /^\d{6}$/);
});

test('hashAuthCode y verifyAuthCodeHash validan por email y código', () => {
  const hash = hashAuthCode('kari@example.com', '123456', { secret: 'secret' });

  assert.equal(verifyAuthCodeHash('kari@example.com', '123456', hash, { secret: 'secret' }), true);
  assert.equal(verifyAuthCodeHash('kari@example.com', '000000', hash, { secret: 'secret' }), false);
  assert.equal(verifyAuthCodeHash('otro@example.com', '123456', hash, { secret: 'secret' }), false);
});

test('authCodeExpiresAt usa TTL de 10 minutos por defecto y devuelve Date (para el índice TTL)', () => {
  const expiresAt = authCodeExpiresAt({ now: new Date('2026-07-09T12:00:00Z').getTime() });
  assert.ok(expiresAt instanceof Date);
  assert.equal(expiresAt.toISOString(), '2026-07-09T12:10:00.000Z');
});

test('authCodeNotExpiredFilter cubre expiresAt Date y string ISO heredado', () => {
  const now = Date.parse('2026-07-09T12:00:00Z');
  const filter = authCodeNotExpiredFilter(now);
  assert.deepEqual(filter, {
    $or: [
      { expiresAt: { $gt: new Date(now) } },
      { expiresAt: { $gt: '2026-07-09T12:00:00.000Z' } },
    ],
  });
  assert.equal(authCodeExpiresAtMs('2026-07-09T12:10:00.000Z'), now + 600_000);
  assert.equal(authCodeExpiresAtMs(new Date(now)), now);
  assert.equal(authCodeExpiresAtMs('basura'), null);
});
