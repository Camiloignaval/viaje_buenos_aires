import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import {
  SESSION_COOKIE_NAME,
  SESSION_REVOKED_MESSAGE,
  AuthError,
  createSessionToken,
  parseCookies,
  requireUser,
  revokeUserSessions,
  serializeCookie,
  verifySessionToken,
} from './platformAuth.js';

const SECRET = 'test-secret';
const NOW = new Date('2026-07-09T12:00:00Z').getTime();

// --- Revocación de sesiones (sessionVersion) --------------------------------
const USER_ID = new ObjectId();

function usersStub(doc) {
  const calls = [];
  return {
    calls,
    collection: {
      async findOne(filter, options) {
        calls.push({ op: 'findOne', filter, options });
        return doc && String(filter._id) === String(doc._id) ? doc : null;
      },
      async updateOne(filter, update) {
        calls.push({ op: 'updateOne', filter, update });
        const current = doc?.sessionVersion ?? null;
        const expected = filter.sessionVersion;
        const ok = expected && typeof expected === 'object' ? expected.$in.includes(current) : expected === current;
        if (!doc || !ok) return { matchedCount: 0 };
        doc.sessionVersion = (doc.sessionVersion ?? 0) + update.$inc.sessionVersion;
        return { matchedCount: 1 };
      },
    },
  };
}

function reqWith(token) {
  return { headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` } };
}

function resStub() {
  return {
    statusCode: 200,
    body: undefined,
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

test('el token incluye sessionVersion (sv) y los tokens viejos sin sv valen como 0', () => {
  const token = createSessionToken({ id: 'u', email: 'a@b.co', sessionVersion: 4 }, { secret: SECRET, now: NOW });
  assert.equal(verifySessionToken(token, { secret: SECRET, now: NOW }).sessionVersion, 4);
  const legacy = createSessionToken({ id: 'u', email: 'a@b.co' }, { secret: SECRET, now: NOW });
  assert.equal(verifySessionToken(legacy, { secret: SECRET, now: NOW }).sessionVersion, 0);
});

test('requireUser acepta la versión vigente con una sola lectura de users', async () => {
  const { collection, calls } = usersStub({ _id: USER_ID });
  const token = createSessionToken({ id: String(USER_ID), email: 'a@b.co' }, { secret: SECRET });
  const session = await requireUser(reqWith(token), resStub(), {
    secret: SECRET,
    getUsersCollection: async () => collection,
  });
  assert.equal(session.userId, String(USER_ID));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].options, { projection: { sessionVersion: 1 } });
});

test('requireUser rechaza (401) un token de una versión revocada', async () => {
  const { collection } = usersStub({ _id: USER_ID, sessionVersion: 1 });
  const token = createSessionToken({ id: String(USER_ID), email: 'a@b.co', sessionVersion: 0 }, { secret: SECRET });
  const options = { secret: SECRET, getUsersCollection: async () => collection };
  const res = resStub();
  assert.equal(await requireUser(reqWith(token), res, options), null);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, SESSION_REVOKED_MESSAGE);

  await assert.rejects(() => requireUser(reqWith(token), undefined, options), AuthError);
});

test('requireUser rechaza un usuario borrado y responde 500 genérico si Mongo falla', async () => {
  const token = createSessionToken({ id: String(USER_ID), email: 'a@b.co' }, { secret: SECRET });
  const gone = resStub();
  await requireUser(reqWith(token), gone, { secret: SECRET, getUsersCollection: async () => usersStub(null).collection });
  assert.equal(gone.statusCode, 401);

  const broken = resStub();
  const failing = {
    findOne: async () => {
      throw Object.assign(new Error('MongoNetworkError secreto'), { name: 'MongoNetworkError' });
    },
  };
  const original = console.error;
  console.error = () => {};
  try {
    await requireUser(reqWith(token), broken, { secret: SECRET, getUsersCollection: async () => failing });
  } finally {
    console.error = original;
  }
  assert.equal(broken.statusCode, 500);
  assert.doesNotMatch(JSON.stringify(broken.body), /secreto/);
});

test('requireUser trata un token con JSON corrupto como sesión inválida (401)', async () => {
  const header = Buffer.from('{"alg":"HS256"').toString('base64url');
  const unsigned = `${header}.${header}`;
  const signature = crypto.createHmac('sha256', SECRET).update(unsigned).digest('base64url');
  const res = resStub();
  await requireUser(reqWith(`${unsigned}.${signature}`), res, { secret: SECRET });
  assert.equal(res.statusCode, 401);
});

test('revokeUserSessions incrementa la versión solo si el token presentado sigue vigente', async () => {
  const doc = { _id: USER_ID };
  const { collection } = usersStub(doc);
  const deps = { getUsersCollection: async () => collection };
  assert.equal(await revokeUserSessions({ userId: String(USER_ID), sessionVersion: 0 }, deps), true);
  assert.equal(doc.sessionVersion, 1);
  // El mismo token (versión 0) ya no puede volver a revocar.
  assert.equal(await revokeUserSessions({ userId: String(USER_ID), sessionVersion: 0 }, deps), false);
  assert.equal(doc.sessionVersion, 1);
});

test('createSessionToken y verifySessionToken hacen round-trip de usuario', () => {
  const token = createSessionToken({ id: 'user-1', email: 'KARI@EXAMPLE.COM' }, { secret: SECRET, now: NOW });
  const session = verifySessionToken(token, { secret: SECRET, now: NOW + 1000 });

  assert.equal(session.userId, 'user-1');
  assert.equal(session.email, 'kari@example.com');
  assert.equal(session.expiresAt, '2026-08-08T12:00:00.000Z');
});

test('verifySessionToken rechaza tokens expirados', () => {
  const token = createSessionToken({ id: 'user-1', email: 'kari@example.com' }, { secret: SECRET, now: NOW, ttlSeconds: 10 });

  assert.throws(
    () => verifySessionToken(token, { secret: SECRET, now: NOW + 11_000 }),
    (error) => error instanceof AuthError && error.statusCode === 401 && error.message === 'Sesión expirada.'
  );
});

test('verifySessionToken rechaza firmas inválidas', () => {
  const token = createSessionToken({ id: 'user-1', email: 'kari@example.com' }, { secret: SECRET, now: NOW });

  assert.throws(
    () => verifySessionToken(`${token.slice(0, -1)}x`, { secret: SECRET, now: NOW }),
    (error) => error instanceof AuthError && error.statusCode === 401
  );
});

test('parseCookies lee cookies codificadas', () => {
  const parsed = parseCookies(`${SESSION_COOKIE_NAME}=abc.def; email=kari%40example.com`);

  assert.equal(parsed[SESSION_COOKIE_NAME], 'abc.def');
  assert.equal(parsed.email, 'kari@example.com');
});

test('serializeCookie crea cookie httpOnly segura para sesión', () => {
  const cookie = serializeCookie(SESSION_COOKIE_NAME, 'token', { maxAge: 60, secure: true });

  assert.equal(cookie, 'alaia_session=token; Path=/; SameSite=Lax; HttpOnly; Secure; Max-Age=60');
});
