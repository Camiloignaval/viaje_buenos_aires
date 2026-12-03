import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import { buildPlatformConfig } from '../../lib/platformConfig.js';
import { apiRoutes } from '../../lib/apiRoutes.js';
import { DRAFT_PHASES, DRAFT_STATUSES } from '../../lib/storyGeneration.js';
import { createAdminTripGenerateHandler } from './trips/[tripId]/generate.js';
import { createAdminTripDraftHandler } from './trips/[tripId]/draft.js';

function response() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name] = value; },
  };
}

const noCors = () => false;
const allowAdmin = async () => ({ via: 'token' });
const denyAdmin = async (req, res) => { res.status(401).json({ error: 'Token de administración inválido.' }); return null; };
const enabledConfig = () => buildPlatformConfig({ ENABLE_AI_GENERATION: 'true', ANTHROPIC_API_KEY: 'sk-test' });
const tripId = new ObjectId();

function trip(overrides = {}) {
  return {
    _id: tripId,
    title: 'Lisboa con Kari',
    destination: { countryCode: 'PT', countryName: 'Portugal', cityName: 'Lisboa', timezone: 'Europe/Lisbon' },
    startDateTime: '2027-03-01T10:00',
    endDateTime: '2027-03-02T18:00',
    expectedTravelers: 2,
    ownerId: null,
    members: [],
    storyStatus: 'requested',
    ...overrides,
  };
}

function validPackage() {
  return {
    storyId: `story-${tripId}`,
    schemaVersion: '1.4',
    metadata: {
      destination: 'Lisboa',
      destinationCountryCode: 'PT',
      title: 'Lisboa, 2027',
      travelDates: { start: '2027-03-01', end: '2027-03-02' },
      language: 'es',
    },
    storyMood: { primary: 'calm' },
    unlockRulesDefault: { requiresDateReached: true },
    chapters: [{ id: 'chapter-1', order: 1, title: 'Llegar' }, { id: 'chapter-2', order: 2, title: 'Volver' }],
    baseCopy: { welcomeMessage: 'Hola' },
  };
}

/** Colección en memoria con lo mínimo que usan las rutas. */
function memoryDrafts(initial = []) {
  const docs = initial.map((doc) => ({ ...doc }));
  const matches = (doc, filter) => Object.entries(filter).every(([key, value]) => String(doc[key]) === String(value));
  return {
    docs,
    async findOne(filter) { return docs.find((doc) => matches(doc, filter)) ?? null; },
    async insertOne(doc) { const _id = new ObjectId(); docs.push({ ...doc, _id }); return { insertedId: _id }; },
    async updateOne(filter, update) {
      const doc = docs.find((item) => matches(item, filter));
      if (!doc) return { modifiedCount: 0 };
      Object.assign(doc, update.$set);
      return { modifiedCount: 1 };
    },
  };
}

function fakeClient(texts) {
  const calls = [];
  return {
    calls,
    beta: {
      messages: {
        stream(params) {
          calls.push(params);
          const text = texts.shift();
          return { finalMessage: async () => ({ model: params.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 2 }, content: [{ type: 'text', text }] }) };
        },
      },
    },
  };
}

function generateHandler({ drafts = memoryDrafts(), config = enabledConfig, authorize = allowAdmin, client = fakeClient([]), tripDoc = trip(), now } = {}) {
  return createAdminTripGenerateHandler({
    applyCors: noCors,
    requireAdmin: authorize,
    getConfig: config,
    getTripsCollection: async () => ({ findOne: async () => tripDoc }),
    getUsersCollection: async () => ({ findOne: async () => null }),
    getDraftsCollection: async () => drafts,
    createClient: () => client,
    ...(now ? { now } : {}),
  });
}

test('apiRoutes registra generate y draft una sola vez', () => {
  for (const path of ['/api/admin/trips/:tripId/generate', '/api/admin/trips/:tripId/draft']) {
    assert.equal(apiRoutes.filter((route) => route.path === path).length, 1, path);
  }
});

test('POST generate exige admin', async () => {
  const res = response();
  await generateHandler({ authorize: denyAdmin })({ method: 'POST', query: { tripId: String(tripId) } }, res);
  assert.equal(res.statusCode, 401);
});

test('POST generate responde 503 en español si el flag o la clave faltan', async () => {
  for (const env of [{ ANTHROPIC_API_KEY: 'sk-test' }, { ENABLE_AI_GENERATION: 'true' }]) {
    const res = response();
    await generateHandler({ config: () => buildPlatformConfig(env) })({ method: 'POST', query: { tripId: String(tripId) } }, res);
    assert.equal(res.statusCode, 503);
    assert.match(res.body.error, /ENABLE_AI_GENERATION|ANTHROPIC_API_KEY/);
  }
});

test('POST generate rechaza otros métodos y viajes sin destino estructurado', async () => {
  const wrong = response();
  await generateHandler()({ method: 'GET', query: { tripId: String(tripId) } }, wrong);
  assert.equal(wrong.statusCode, 405);

  const legacy = response();
  await generateHandler({ tripDoc: trip({ destination: 'Lisboa' }) })({ method: 'POST', query: { tripId: String(tripId) } }, legacy);
  assert.equal(legacy.statusCode, 409);
});

test('POST generate guarda un borrador ready sin publicar nada', async () => {
  const drafts = memoryDrafts();
  const client = fakeClient([JSON.stringify(validPackage())]);
  const res = response();
  await generateHandler({ drafts, client })({ method: 'POST', query: { tripId: String(tripId) }, body: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.draft.status, DRAFT_STATUSES.ready);
  assert.equal(res.body.draft.storyPackage.storyId, `story-${tripId}`);
  assert.equal(drafts.docs.length, 1);
  assert.equal(drafts.docs[0].status, DRAFT_STATUSES.ready);
  assert.equal(client.calls.length, 1);
  // El prompt real del viaje llega como mensaje de usuario.
  assert.match(client.calls[0].messages[0].content[0].text, /story-/);
});

test('POST generate valida compatibilidad con el viaje y repara una vez', async () => {
  const wrongDates = { ...validPackage(), metadata: { ...validPackage().metadata, travelDates: { start: '2027-01-01', end: '2027-01-02' } } };
  const client = fakeClient([JSON.stringify(wrongDates), JSON.stringify(validPackage())]);
  const res = response();
  await generateHandler({ client })({ method: 'POST', query: { tripId: String(tripId) } }, res);
  assert.equal(res.body.draft.status, DRAFT_STATUSES.ready);
  assert.match(client.calls[1].messages[0].content[1].text, /metadata\.travelDates/);
});

test('POST generate responde 409 si ya hay una generación vigente y permite reiniciar una huérfana', async () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const active = memoryDrafts([{ _id: new ObjectId(), tripId, status: DRAFT_STATUSES.generating, phase: DRAFT_PHASES.initial, leaseUntil: new Date(now + 60_000).toISOString(), updatedAt: 'x' }]);
  const busy = response();
  await generateHandler({ drafts: active, now: () => now })({ method: 'POST', query: { tripId: String(tripId) } }, busy);
  assert.equal(busy.statusCode, 409);

  const orphan = memoryDrafts([{ _id: new ObjectId(), tripId, status: DRAFT_STATUSES.generating, phase: DRAFT_PHASES.initial, leaseUntil: new Date(now - 1).toISOString(), updatedAt: 'x' }]);
  const restarted = response();
  await generateHandler({ drafts: orphan, now: () => now, client: fakeClient([JSON.stringify(validPackage())]) })(
    { method: 'POST', query: { tripId: String(tripId) } },
    restarted,
  );
  assert.equal(restarted.statusCode, 200);
  assert.equal(orphan.docs.length, 1);
  assert.equal(orphan.docs[0].status, DRAFT_STATUSES.ready);
});

test('POST generate step=repair continúa un borrador pendiente y responde 409 si no hay', async () => {
  const none = response();
  await generateHandler()({ method: 'POST', query: { tripId: String(tripId) }, body: { step: 'repair' } }, none);
  assert.equal(none.statusCode, 409);

  const now = Date.now();
  const drafts = memoryDrafts([{
    _id: new ObjectId(),
    tripId,
    status: DRAFT_STATUSES.generating,
    phase: DRAFT_PHASES.repairPending,
    lastOutput: '{"roto":true}',
    issues: ['chapters: falta'],
    leaseUntil: new Date(now + 60_000).toISOString(),
    updatedAt: 'x',
  }]);
  const client = fakeClient([JSON.stringify(validPackage())]);
  const res = response();
  await generateHandler({ drafts, client })({ method: 'POST', query: { tripId: String(tripId) }, body: JSON.stringify({ step: 'repair' }) }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.draft.status, DRAFT_STATUSES.ready);
  assert.match(client.calls[0].messages[0].content[1].text, /roto/);
  assert.equal(drafts.docs[0].lastOutput, null);
});

function draftHandler({ drafts = memoryDrafts(), authorize = allowAdmin, config = enabledConfig, now } = {}) {
  return createAdminTripDraftHandler({
    applyCors: noCors,
    requireAdmin: authorize,
    getConfig: config,
    getDraftsCollection: async () => drafts,
    ...(now ? { now } : {}),
  });
}

test('GET draft exige admin y devuelve null cuando no hay borrador', async () => {
  const denied = response();
  await draftHandler({ authorize: denyAdmin })({ method: 'GET', query: { tripId: String(tripId) } }, denied);
  assert.equal(denied.statusCode, 401);

  const res = response();
  await draftHandler({ config: () => buildPlatformConfig({}) })({ method: 'GET', query: { tripId: String(tripId) } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.draft, null);
  assert.equal(res.body.ai.available, false);
  assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('GET draft informa el progreso y marca como failed una generación vencida', async () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const doc = { _id: new ObjectId(), tripId, status: DRAFT_STATUSES.generating, phase: DRAFT_PHASES.repair, leaseUntil: new Date(now + 1000).toISOString() };
  const drafts = memoryDrafts([doc]);

  const running = response();
  await draftHandler({ drafts, now: () => now })({ method: 'GET', query: { tripId: String(tripId) } }, running);
  assert.equal(running.body.draft.status, DRAFT_STATUSES.generating);
  assert.equal(running.body.draft.phase, DRAFT_PHASES.repair);
  assert.equal(running.body.ai.available, true);

  const late = response();
  await draftHandler({ drafts, now: () => now + 5000 })({ method: 'GET', query: { tripId: String(tripId) } }, late);
  assert.equal(late.body.draft.status, DRAFT_STATUSES.failed);
});

test('GET draft responde 400 con un tripId inválido', async () => {
  const res = response();
  await draftHandler()({ method: 'GET', query: { tripId: 'nope' } }, res);
  assert.equal(res.statusCode, 400);
});
