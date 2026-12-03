import assert from 'node:assert/strict';
import test from 'node:test';
import { createCompanionCronHandler } from './companion.js';

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {},
  };
}

const quiet = { info() {}, error() {} };
const NOW = new Date('2026-07-16T13:00:00Z');

test('GET /api/cron/companion falla cerrado si CRON_SECRET no está configurado', async () => {
  let ran = false;
  const handler = createCompanionCronHandler({ env: {}, run: async () => { ran = true; }, logger: quiet });
  const res = response();
  await handler({ method: 'GET', headers: { authorization: 'Bearer ' } }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(ran, false);
});

test('GET /api/cron/companion exige Authorization: Bearer CRON_SECRET', async () => {
  let ran = false;
  const handler = createCompanionCronHandler({ env: { CRON_SECRET: 's3cret' }, run: async () => { ran = true; }, logger: quiet });
  for (const authorization of [undefined, 'Bearer otro', 's3cret', 'Bearer s3cret2']) {
    const res = response();
    await handler({ method: 'GET', headers: { authorization } }, res);
    assert.equal(res.statusCode, 401, String(authorization));
  }
  assert.equal(ran, false);
});

test('GET /api/cron/companion corre el acompañamiento con la hora actual', async () => {
  const calls = [];
  const handler = createCompanionCronHandler({
    env: { CRON_SECRET: 's3cret' },
    run: async (input) => { calls.push(input); return { sent: 2 }; },
    now: () => NOW,
    logger: quiet,
  });
  const res = response();
  await handler({ method: 'GET', headers: { authorization: 'Bearer s3cret' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, summary: { sent: 2 } });
  assert.deepEqual(calls, [{ now: NOW }]);
});

test('/api/cron/companion solo acepta GET', async () => {
  const handler = createCompanionCronHandler({ env: { CRON_SECRET: 's3cret' }, run: async () => ({}), logger: quiet });
  const res = response();
  await handler({ method: 'POST', headers: { authorization: 'Bearer s3cret' } }, res);
  assert.equal(res.statusCode, 405);
});
