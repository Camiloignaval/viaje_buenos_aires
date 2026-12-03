import assert from 'node:assert/strict';
import test from 'node:test';
import { createClientErrorsHandler } from './client-errors.js';
import { createRateLimiter } from '../lib/clientErrors.js';
import { apiRoutes } from '../lib/apiRoutes.js';
import { renderTemplate } from '../lib/email/templates.js';
import { SystemAlertEmail } from '../lib/email/senders/sendSystemAlertEmail.js';

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function setup(overrides = {}) {
  const recorded = [];
  const handler = createClientErrorsHandler({
    applyCors: () => false,
    verifySessionToken: () => ({ userId: 'user-1' }),
    recordError: async (report, options) => recorded.push({ report, options }),
    rateLimiter: createRateLimiter({ max: 3, windowMs: 60_000 }),
    now: () => 1000,
    ...overrides,
  });
  return { handler, recorded };
}

async function post(handler, body, headers = {}) {
  const res = createResponse();
  await handler({ method: 'POST', headers: { 'x-forwarded-for': '1.2.3.4', ...headers }, body }, res);
  return res;
}

test('POST /api/client-errors está registrado', () => {
  assert.equal(apiRoutes.filter((route) => route.path === '/api/client-errors').length, 1);
});

test('client-errors registra un reporte saneado con el userId de la cookie (202)', async () => {
  const { handler, recorded } = setup();
  const res = await post(
    handler,
    { message: 'boom', source: 'route', path: '/trips/64b7f0c2a1b2c3d4e5f60718', email: 'x@y.co' },
    { cookie: 'alaia_session=tok' },
  );
  assert.equal(res.statusCode, 202);
  assert.equal(recorded[0].options.userId, 'user-1');
  assert.equal(recorded[0].report.path, '/trips/:id');
  assert.equal('email' in recorded[0].report, false);
});

test('client-errors sin sesión guarda userId null; token inválido no rompe', async () => {
  const anon = setup();
  await post(anon.handler, { message: 'boom' });
  assert.equal(anon.recorded[0].options.userId, null);

  const broken = setup({
    verifySessionToken: () => {
      throw new Error('Sesión inválida.');
    },
  });
  const res = await post(broken.handler, { message: 'boom' }, { cookie: 'alaia_session=x' });
  assert.equal(res.statusCode, 202);
  assert.equal(broken.recorded[0].options.userId, null);
});

test('client-errors rechaza cuerpos grandes (413), inválidos (400) y otros métodos (405)', async () => {
  const { handler, recorded } = setup();
  assert.equal((await post(handler, { message: 'x'.repeat(9000) })).statusCode, 413);
  assert.equal((await post(handler, {}, { 'content-length': '20000' })).statusCode, 413);
  assert.equal((await post(handler, '{nope')).statusCode, 400);
  assert.equal((await post(handler, { stack: 'sin mensaje' })).statusCode, 400);
  const res = createResponse();
  await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(recorded.length, 0);
});

test('client-errors limita por IP aunque cambie la sesión (429)', async () => {
  let n = 0;
  const { handler, recorded } = setup({ verifySessionToken: () => ({ userId: `user-${(n += 1)}` }) });
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await post(handler, { message: 'boom' }, { cookie: 'alaia_session=t' })).statusCode, 202);
  }
  assert.equal((await post(handler, { message: 'boom' }, { cookie: 'alaia_session=t' })).statusCode, 429);
  assert.equal((await post(handler, { message: 'boom' }, { 'x-forwarded-for': '5.6.7.8' })).statusCode, 202);
  assert.equal(recorded.length, 4);
});

test('SystemAlertEmail renderiza el reporte', async () => {
  const { html, text } = await renderTemplate(SystemAlertEmail, {
    report: { source: 'server', name: 'TypeError', message: 'boom', fingerprint: 'abc', createdAt: new Date(0) },
  });
  assert.match(html, /Error inesperado en Alaia/);
  assert.match(text, /boom/);
});
