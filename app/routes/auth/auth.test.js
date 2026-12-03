import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestCodeHandler } from './request-code.js';
import { createVerifyCodeHandler } from './verify-code.js';
import { AUTH_CODE_MAX_ATTEMPTS } from '../../lib/platformAuthCodes.js';

// --- Colección en memoria con el subconjunto de operadores que usan las rutas.
function matches(doc, filter) {
  return Object.entries(filter).every(([key, condition]) => {
    const value = doc[key];
    if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
      return Object.entries(condition).every(([op, expected]) => {
        if (op === '$gt') return value > expected;
        if (op === '$lt') return (value ?? 0) < expected;
        if (op === '$gte') return (value ?? 0) >= expected;
        throw new Error(`operador no soportado ${op}`);
      });
    }
    if (condition === null) return value == null;
    return value === condition;
  });
}

function applyUpdate(doc, update) {
  Object.assign(doc, update.$set ?? {});
  for (const [key, amount] of Object.entries(update.$inc ?? {})) {
    doc[key] = (doc[key] ?? 0) + amount;
  }
}

function createCollection(initial = []) {
  const docs = initial.map((doc, index) => ({ _id: `id-${index}`, ...doc }));
  let nextId = docs.length;
  return {
    docs,
    async findOne(filter) {
      return docs.find((doc) => matches(doc, filter)) ?? null;
    },
    async updateOne(filter, update, options = {}) {
      const doc = docs.find((item) => matches(item, filter));
      if (doc) {
        applyUpdate(doc, update);
        return { matchedCount: 1, modifiedCount: 1 };
      }
      if (options.upsert) {
        const created = { _id: `id-${nextId++}`, ...update.$setOnInsert };
        applyUpdate(created, update);
        docs.push(created);
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0 };
    },
    async findOneAndUpdate(filter, update) {
      const doc = docs.find((item) => matches(item, filter));
      if (!doc) return null;
      applyUpdate(doc, update);
      return { ...doc };
    },
  };
}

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

const noCors = () => false;
const EMAIL = 'kari@example.com';
const T0 = Date.parse('2026-12-02T12:00:00Z');

function requestHandler(collection, { now = () => T0, delivered = [] } = {}) {
  return createRequestCodeHandler({
    applyCors: noCors,
    getAuthCodesCollection: async () => collection,
    deliverAuthCode: async (email, code) => delivered.push({ email, code }),
    generateAuthCode: () => '123456',
    hashAuthCode: (email, code) => `hash:${email}:${code}`,
    now,
  });
}

function verifyHandler(collection, users = createCollection()) {
  return createVerifyCodeHandler({
    applyCors: noCors,
    getAuthCodesCollection: async () => collection,
    getUsersCollection: async () => users,
    verifyAuthCodeHash: (email, code, hash) => hash === `hash:${email}:${code}`,
    createSessionToken: () => 'token',
    verifySessionToken: () => ({ expiresAt: '2027-01-01T00:00:00.000Z' }),
    setSessionCookie: () => {},
    now: () => T0 + 1000,
  });
}

async function call(handler, body) {
  const res = createResponse();
  await handler({ method: 'POST', headers: {}, body }, res);
  return res;
}

test('request-code emite un código y aplica cooldown de 60 s (429)', async () => {
  const collection = createCollection();
  const delivered = [];
  let now = T0;
  const handler = requestHandler(collection, { now: () => now, delivered });

  assert.equal((await call(handler, { email: EMAIL })).statusCode, 200);
  assert.equal(delivered.length, 1);

  now = T0 + 30_000;
  const blocked = await call(handler, { email: EMAIL });
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.body.error, 'Espera un momento antes de pedir otro código.');
  assert.equal(delivered.length, 1);

  now = T0 + 61_000;
  assert.equal((await call(handler, { email: EMAIL })).statusCode, 200);
  assert.equal(collection.docs.length, 1);
});

test('request-code limita a 5 códigos por email por hora', async () => {
  const collection = createCollection();
  let now = T0;
  const handler = requestHandler(collection, { now: () => now });

  for (let i = 0; i < 5; i += 1) {
    now = T0 + i * 61_000;
    assert.equal((await call(handler, { email: EMAIL })).statusCode, 200, `envío ${i + 1}`);
  }
  now = T0 + 5 * 61_000;
  assert.equal((await call(handler, { email: EMAIL })).statusCode, 429);

  now = T0 + 60 * 60 * 1000 + 1;
  assert.equal((await call(handler, { email: EMAIL })).statusCode, 200);
});

test('request-code rechaza email inválido con 400', async () => {
  const res = await call(requestHandler(createCollection()), { email: 'kari' });
  assert.equal(res.statusCode, 400);
});

function pendingCode(overrides = {}) {
  return {
    email: EMAIL,
    codeHash: `hash:${EMAIL}:123456`,
    expiresAt: '2026-12-02T12:10:00.000Z',
    consumedAt: null,
    attempts: 0,
    ...overrides,
  };
}

test('verify-code acepta el código correcto y lo consume (un solo uso)', async () => {
  const collection = createCollection([pendingCode()]);
  const handler = verifyHandler(collection);

  const ok = await call(handler, { email: EMAIL, code: '123456' });
  assert.equal(ok.statusCode, 200);
  assert.ok(collection.docs[0].consumedAt);

  const reused = await call(handler, { email: EMAIL, code: '123456' });
  assert.equal(reused.statusCode, 401);
});

test(`verify-code bloquea tras ${AUTH_CODE_MAX_ATTEMPTS} intentos aunque luego llegue el código correcto`, async () => {
  const collection = createCollection([pendingCode()]);
  const handler = verifyHandler(collection);

  for (let i = 0; i < AUTH_CODE_MAX_ATTEMPTS; i += 1) {
    assert.equal((await call(handler, { email: EMAIL, code: '000000' })).statusCode, 401);
  }
  assert.ok(collection.docs[0].consumedAt, 'el código queda invalidado');
  assert.equal(collection.docs[0].invalidatedReason, 'too_many_attempts');

  const correct = await call(handler, { email: EMAIL, code: '123456' });
  assert.equal(correct.statusCode, 401);
});

test('verify-code invalida un código heredado que ya tenía attempts >= 5', async () => {
  const collection = createCollection([pendingCode({ attempts: 7 })]);
  const res = await call(verifyHandler(collection), { email: EMAIL, code: '123456' });
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'Demasiados intentos. Pide un código nuevo.');
  assert.ok(collection.docs[0].consumedAt);
});

test('verify-code rechaza códigos expirados', async () => {
  const collection = createCollection([pendingCode({ expiresAt: '2026-12-02T11:59:00.000Z' })]);
  const res = await call(verifyHandler(collection), { email: EMAIL, code: '123456' });
  assert.equal(res.statusCode, 401);
});
