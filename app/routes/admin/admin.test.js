import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import { requireAdmin, tokensMatch } from './adminAuth.js';
import { createAdminTripsHandler, storyStatusFilter } from './trips.js';
import { createAdminTripBriefHandler } from './trips/[tripId]/brief.js';
import { createAdminTripStoryHandler, storyTripCompatibilityIssues } from './trips/[tripId]/story.js';
import { createTripStoryHandler } from '../trips/[tripId]/story.js';
import { createStoryByIdHandler } from '../stories/[storyId].js';
import { createBaseStoriesHandler } from '../stories/base.js';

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
const tripId = new ObjectId();
const ownerId = new ObjectId();
const memberId = new ObjectId();

function trip(overrides = {}) {
  return {
    _id: tripId,
    title: 'Lisboa con Kari',
    destination: { countryCode: 'PT', countryName: 'Portugal', cityName: 'Lisboa', timezone: 'Europe/Lisbon' },
    startDateTime: '2027-03-01T10:00',
    endDateTime: '2027-03-02T18:00',
    expectedTravelers: 2,
    ownerId,
    members: [{ userId: ownerId, role: 'owner' }, { userId: memberId, role: 'editor' }],
    baseStoryId: null,
    storyStatus: 'requested',
    ...overrides,
  };
}

function storyPackage(overrides = {}) {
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
    baseCopy: { welcomeMessage: 'Hola', dailyOpenTemplate: 'Buenos días', dailyCloseTemplate: 'Descansen' },
    ...overrides,
  };
}

// --- requireAdmin --------------------------------------------------------------

function adminConfig({ apiToken = '', emails = [] } = {}) {
  return { admin: { apiToken, emails } };
}

test('tokensMatch compara en tiempo constante y rechaza vacíos', () => {
  assert.equal(tokensMatch('abc', 'abc'), true);
  assert.equal(tokensMatch('abc', 'abcd'), false);
  assert.equal(tokensMatch('', 'abc'), false);
  assert.equal(tokensMatch('abc', ''), false);
});

test('requireAdmin: Bearer válido pasa; inválido 401; sin token configurado 503 (fail closed)', async () => {
  const req = { headers: { authorization: 'Bearer secreto' } };
  assert.deepEqual(await requireAdmin(req, response(), { config: adminConfig({ apiToken: 'secreto' }) }), { via: 'token' });

  const wrong = response();
  assert.equal(await requireAdmin({ headers: { authorization: 'Bearer otro' } }, wrong, { config: adminConfig({ apiToken: 'secreto' }) }), null);
  assert.equal(wrong.statusCode, 401);

  const missing = response();
  assert.equal(await requireAdmin(req, missing, { config: adminConfig({ emails: ['a@x.com'] }) }), null);
  assert.equal(missing.statusCode, 503);

  const nothing = response();
  assert.equal(await requireAdmin({ headers: {} }, nothing, { config: adminConfig() }), null);
  assert.equal(nothing.statusCode, 503);
});

test('requireAdmin: sesión con email en ADMIN_EMAILS pasa; otra sesión 403; sin sesión 401', async () => {
  const config = adminConfig({ emails: ['owner@alaia.cl'] });
  const ok = await requireAdmin({ headers: {} }, response(), { config, authenticate: async () => ({ email: 'Owner@Alaia.cl' }) });
  assert.deepEqual(ok, { via: 'session', email: 'owner@alaia.cl' });

  const forbidden = response();
  await requireAdmin({ headers: {} }, forbidden, { config, authenticate: async () => ({ email: 'kari@example.com' }) });
  assert.equal(forbidden.statusCode, 403);

  const anonymous = response();
  await requireAdmin({ headers: {} }, anonymous, { config, authenticate: async () => { throw new Error('sin sesión'); } });
  assert.equal(anonymous.statusCode, 401);
});

// --- GET /api/admin/trips ------------------------------------------------------

test('storyStatusFilter incluye viajes legacy sin storyStatus', () => {
  assert.deepEqual(storyStatusFilter('requested').$or[1], { storyStatus: { $exists: false }, baseStoryId: null });
  assert.deepEqual(storyStatusFilter(undefined), {});
});

test('GET /api/admin/trips lista pendientes y valida storyStatus', async () => {
  let filter;
  const handler = createAdminTripsHandler({
    applyCors: noCors,
    requireAdmin: allowAdmin,
    getTripsCollection: async () => ({
      find: (query) => {
        filter = query;
        return { sort: () => ({ limit: () => ({ toArray: async () => [trip({ storyRequestedAt: '2026-12-03' })] }) }) };
      },
    }),
  });
  const res = response();
  await handler({ method: 'GET', query: { storyStatus: 'requested' } }, res);
  assert.equal(res.statusCode, 200);
  assert.ok(filter.$or);
  assert.deepEqual(res.body.trips[0], {
    id: String(tripId),
    title: 'Lisboa con Kari',
    destination: 'Lisboa, Portugal',
    startDateTime: '2027-03-01T10:00',
    endDateTime: '2027-03-02T18:00',
    storyStatus: 'requested',
    baseStoryId: null,
    storyRequestedAt: '2026-12-03',
    createdAt: null,
  });

  const bad = response();
  await handler({ method: 'GET', query: { storyStatus: 'publicada' } }, bad);
  assert.equal(bad.statusCode, 400);
});

test('GET /api/admin/trips responde lo que diga requireAdmin (no lista sin permiso)', async () => {
  const handler = createAdminTripsHandler({
    applyCors: noCors,
    requireAdmin: async (_req, res) => { res.status(401).json({ error: 'no' }); return null; },
    getTripsCollection: async () => assert.fail('no debería consultar'),
  });
  const res = response();
  await handler({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 401);
});

// --- GET /api/admin/trips/:tripId/brief ----------------------------------------

test('GET brief devuelve { brief, prompt } con el owner', async () => {
  const handler = createAdminTripBriefHandler({
    applyCors: noCors,
    requireAdmin: allowAdmin,
    getTripsCollection: async () => ({ findOne: async () => trip() }),
    getUsersCollection: async () => ({ findOne: async () => ({ displayName: 'Camilo', email: 'c@example.com' }) }),
  });
  const res = response();
  await handler({ method: 'GET', query: { tripId: String(tripId) } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.brief.json.owner.email, 'c@example.com');
  assert.match(res.body.prompt, new RegExp(`story-${tripId}`));
});

// --- POST /api/admin/trips/:tripId/story ----------------------------------------

function publishHandler({ tripDoc = trip(), published = [], updates = [], notified = [] } = {}) {
  return createAdminTripStoryHandler({
    applyCors: noCors,
    requireAdmin: allowAdmin,
    now: () => '2026-12-03T12:00:00.000Z',
    getTripsCollection: async () => ({
      findOne: async () => tripDoc,
      updateOne: async (filter, update) => (updates.push({ filter, update }), { matchedCount: 1 }),
    }),
    getUsersCollection: async () => ({
      find: () => ({
        toArray: async () => [
          { _id: ownerId, email: 'camilo@example.com', displayName: 'Camilo' },
          { _id: memberId, email: 'kari@example.com', displayName: 'Kari' },
        ],
      }),
    }),
    upsertRuntimeStory: async (input) => (published.push(input), `trip-${input.trip._id}`),
    notifyTripStoryReady: async (input) => (notified.push(input), { success: true }),
  });
}

test('publicar valida, guarda en el catálogo runtime, marca ready y avisa a todos los miembros', async () => {
  const published = [];
  const updates = [];
  const notified = [];
  const handler = publishHandler({ published, updates, notified });
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) }, body: { storyPackage: storyPackage() } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.catalogId, `trip-${tripId}`);
  assert.equal(published[0].storyPackage.storyId, `story-${tripId}`);
  assert.deepEqual(updates[0].update.$set, {
    baseStoryId: `trip-${tripId}`,
    storyStatus: 'ready',
    storyReadyAt: '2026-12-03T12:00:00.000Z',
    updatedAt: '2026-12-03T12:00:00.000Z',
  });
  assert.deepEqual(notified[0].recipients.map((r) => r.email), ['camilo@example.com', 'kari@example.com']);
  assert.equal(res.body.notifications.success, true);
});

test('publicar acepta el JSON como string', async () => {
  const res = response();
  await publishHandler()({ method: 'POST', query: { tripId: String(tripId) }, body: { storyPackage: JSON.stringify(storyPackage()) } }, res);
  assert.equal(res.statusCode, 200);
});

test('publicar incluye avisos de recorrido sin bloquear la publicación', async () => {
  const at = (id, lat, lng) => ({ id, title: id, location: { name: id, coordinates: { lat, lng } } });
  const zigzag = storyPackage({
    chapters: [
      { id: 'chapter-1', order: 1, title: 'Zigzag', activities: [at('alfama', 38.7139, -9.1334), at('belem', 38.6916, -9.216), at('graca', 38.7163, -9.1316), at('lxf', 38.7036, -9.1784)] },
      { id: 'chapter-2', order: 2, title: 'Volver' },
    ],
  });
  const published = [];
  const res = response();
  const tripDoc = trip({ accommodation: { type: 'hotel', name: 'Hotel', latitude: 38.7148, longitude: -9.1405 } });
  await publishHandler({ tripDoc, published })({ method: 'POST', query: { tripId: String(tripId) }, body: { storyPackage: zigzag } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(published.length, 1);
  assert.equal(res.body.routeWarnings.length, 1);
  assert.equal(res.body.routeWarnings[0].chapterId, 'chapter-1');
  assert.ok(res.body.routeWarnings[0].afterKm < res.body.routeWarnings[0].beforeKm);

  const clean = response();
  await publishHandler()({ method: 'POST', query: { tripId: String(tripId) }, body: { storyPackage: storyPackage() } }, clean);
  assert.deepEqual(clean.body.routeWarnings, []);
});

test('publicar responde 422 con la lista de errores del validador', async () => {
  const published = [];
  const res = response();
  const invalid = storyPackage({ chapters: [] });
  delete invalid.baseCopy;
  await publishHandler({ published })({ method: 'POST', query: { tripId: String(tripId) }, body: { storyPackage: invalid } }, res);
  assert.equal(res.statusCode, 422);
  assert.ok(res.body.issues.includes('Story Package: falta baseCopy.'));
  assert.equal(published.length, 0);
});

test('publicar responde 422 si el paquete no es compatible con el viaje', async () => {
  const res = response();
  const wrong = storyPackage({ storyId: 'story-otro', metadata: { ...storyPackage().metadata, travelDates: { start: '2027-03-01', end: '2027-03-05' } } });
  await publishHandler()({ method: 'POST', query: { tripId: String(tripId) }, body: { storyPackage: wrong } }, res);
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.issues.length, 2);
});

test('publicar: 400 JSON inválido, 404 viaje inexistente, 409 viaje legacy', async () => {
  const badJson = response();
  await publishHandler()({ method: 'POST', query: { tripId: String(tripId) }, body: { storyPackage: '{nope' } }, badJson);
  assert.equal(badJson.statusCode, 400);

  const missing = response();
  await publishHandler({ tripDoc: null })({ method: 'POST', query: { tripId: String(tripId) }, body: { storyPackage: storyPackage() } }, missing);
  assert.equal(missing.statusCode, 404);

  const legacy = response();
  await publishHandler({ tripDoc: trip({ destination: 'Lisboa', startDateTime: undefined }) })(
    { method: 'POST', query: { tripId: String(tripId) }, body: { storyPackage: storyPackage() } },
    legacy,
  );
  assert.equal(legacy.statusCode, 409);
});

test('storyTripCompatibilityIssues tolera variaciones de acentos y nombre largo de ciudad', () => {
  const baTrip = trip({ destination: { countryCode: 'AR', cityName: 'Buenos Aires' } });
  const pkg = storyPackage({ metadata: { ...storyPackage().metadata, destination: 'Ciudad de Buenos Aires', destinationCountryCode: 'ar' } });
  assert.deepEqual(storyTripCompatibilityIssues(pkg, baTrip), []);
  const other = storyPackage({ metadata: { ...storyPackage().metadata, destination: 'Madrid' } });
  assert.equal(storyTripCompatibilityIssues(other, trip()).length, 1);
});

// --- Lecturas de historia -------------------------------------------------------

test('GET /api/trips/:tripId/story exige membresía y devuelve la historia resuelta', async () => {
  const handler = createTripStoryHandler({
    applyCors: noCors,
    requireTripMember: async () => ({ trip: trip({ baseStoryId: `trip-${tripId}` }) }),
    getBaseStory: async (id) => ({ storyId: id, storyPackage: storyPackage() }),
  });
  const res = response();
  await handler({ method: 'GET', query: { tripId: String(tripId) } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.story.storyId, `trip-${tripId}`);

  const denied = createTripStoryHandler({
    applyCors: noCors,
    requireTripMember: async (_req, r) => { r.status(403).json({ error: 'no' }); return null; },
    getBaseStory: async () => assert.fail('no debería leer'),
  });
  const deniedRes = response();
  await denied({ method: 'GET', query: { tripId: String(tripId) } }, deniedRes);
  assert.equal(deniedRes.statusCode, 403);

  const pending = createTripStoryHandler({ applyCors: noCors, requireTripMember: async () => ({ trip: trip() }) });
  const pendingRes = response();
  await pending({ method: 'GET', query: { tripId: String(tripId) } }, pendingRes);
  assert.equal(pendingRes.statusCode, 404);
});

test('GET /api/stories/:id solo responde a miembros de un viaje con esa historia', async () => {
  const userId = new ObjectId();
  const build = (membership) =>
    createStoryByIdHandler({
      applyCors: noCors,
      requireUser: async () => ({ userId: String(userId), email: 'kari@example.com' }),
      config: () => ({ admin: { emails: [] } }),
      getTripsCollection: async () => ({ findOne: async () => membership }),
      getBaseStory: async (id) => ({ storyId: id }),
    });

  const member = response();
  await build({ _id: tripId })({ method: 'GET', query: { storyId: 'ba-2026' } }, member);
  assert.equal(member.statusCode, 200);

  const stranger = response();
  await build(null)({ method: 'GET', query: { storyId: 'ba-2026' } }, stranger);
  assert.equal(stranger.statusCode, 404);
});

test('GET /api/stories/base es solo para administración', async () => {
  const handler = createBaseStoriesHandler({
    applyCors: noCors,
    requireAdmin: async (_req, res) => { res.status(403).json({ error: 'no' }); return null; },
    listBaseStories: async () => assert.fail('no debería listar'),
  });
  const res = response();
  await handler({ method: 'GET' }, res);
  assert.equal(res.statusCode, 403);
});
