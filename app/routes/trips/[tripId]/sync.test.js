import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import { createTripSyncHandler } from './sync.js';

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {},
  };
}

test('trip sync excluye la partición semántica en lectura, merge, respuesta y escritura', async () => {
  const tripObjectId = new ObjectId();
  let readFilter;
  const writes = [];
  const memories = {
    find(filter) {
      readFilter = filter;
      return {
        toArray: async () => [
          { recordKind: 'alaia_memory_record_v1', legacyId: `semantic-v1:mk1_${'a'.repeat(64)}`, meaning: { text: 'PRIVADO' } },
          { legacyId: 'album-remote', note: 'visible', createdAt: '2026-10-03T12:00:00.000Z', updatedAt: '2026-10-03T12:00:00.000Z' },
        ],
      };
    },
    async updateOne(filter, update, options) { writes.push({ filter, update, options }); },
  };
  const tripStates = {
    async findOne() { return { chapterStatuses: {} }; },
    async updateOne() {},
  };
  const handler = createTripSyncHandler({
    applyCors: () => false,
    requireTripRole: async () => ({ user: { userId: String(new ObjectId()) }, trip: { _id: tripObjectId }, role: 'owner' }),
    getMemoriesCollection: async () => memories,
    getTripStatesCollection: async () => tripStates,
    ensureTripSyncIndexes: async () => {},
    toObjectId: () => tripObjectId,
    now: () => '2026-10-03T15:00:00.000Z',
  });
  const res = response();

  await handler({
    method: 'POST',
    query: { tripId: String(tripObjectId) },
    body: {
      memories: [
        { id: `semantic-v1:mk1_${'b'.repeat(64)}`, note: 'ATAQUE' },
        { id: 'album-local', note: 'queda', createdAt: '2026-10-03T13:00:00.000Z', updatedAt: '2026-10-03T13:00:00.000Z' },
      ],
    },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.memories.map((memory) => memory.id).sort(), ['album-local', 'album-remote']);
  assert.doesNotMatch(JSON.stringify(res.body), /PRIVADO|ATAQUE|semantic-v1/);
  assert.deepEqual(readFilter, {
    $and: [
      { tripId: tripObjectId },
      { recordKind: { $ne: 'alaia_memory_record_v1' } },
      { legacyId: { $not: /^semantic-v1:/ } },
    ],
  });
  // Solo se escribe lo que cambió: el recuerdo remoto intacto no se reescribe.
  assert.equal(writes.length, 1);
  assert.deepEqual(writes.map(({ update }) => update.$set.legacyId), ['album-local']);
  assert.equal(writes[0].update.$set.serverUpdatedAt, '2026-10-03T15:00:00.000Z');
  for (const { filter } of writes) {
    assert.equal(filter.$and[1].recordKind.$ne, 'alaia_memory_record_v1');
    assert.match(String(filter.$and[2].legacyId.$not), /semantic-v1/);
  }
});

function fakeMemoriesCollection(docs) {
  const writes = [];
  const deletes = [];
  return {
    writes,
    deletes,
    find() { return { toArray: async () => docs }; },
    async updateOne(filter, update, options) { writes.push({ filter, update, options }); },
    async deleteMany(filter) { deletes.push(filter); },
  };
}

function handlerWith({ memories, destroyed = [], userId = String(new ObjectId()), now = '2027-01-10T12:00:00.000Z' }) {
  const tripObjectId = new ObjectId();
  return createTripSyncHandler({
    applyCors: () => false,
    requireTripRole: async () => ({ user: { userId }, trip: { _id: tripObjectId }, role: 'editor' }),
    getMemoriesCollection: async () => memories,
    getTripStatesCollection: async () => ({ async findOne() { return null; }, async updateOne() {} }),
    getMediaAssetsCollection: async () => ({}),
    getCloudinary: () => ({ fake: true }),
    destroyUnreferencedTripMedia: async (args) => { destroyed.push(args); return { deleted: args.urls.length, pending: 0 }; },
    ensureTripSyncIndexes: async () => {},
    toObjectId: () => tripObjectId,
    now: () => now,
    logger: { warn() {} },
  });
}

test('trip sync: el reloj del teléfono no decide — una copia limpia con reloj adelantado no pisa', async () => {
  const memories = fakeMemoriesCollection([
    { legacyId: 'm1', note: 'edición de ella', updatedAt: '2027-01-10T11:00:00.000Z', serverUpdatedAt: '2027-01-10T11:00:01.000Z' },
  ]);
  const res = response();
  await handlerWith({ memories })({
    method: 'POST',
    query: { tripId: 'x' },
    body: { memories: [{ id: 'm1', note: 'copia vieja', updatedAt: '2031-01-01T00:00:00.000Z', serverUpdatedAt: '2027-01-09T00:00:00.000Z', dirty: false }] },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.memories[0].note, 'edición de ella');
  assert.equal(res.body.memories[0].dirty, false);
  assert.equal(memories.writes.length, 0);
});

test('trip sync: una lápida borra para todos, firma deletedBy con la sesión y borra la foto de Cloudinary', async () => {
  const photo = 'https://res.cloudinary.com/demo/image/upload/v1/alaia/trips/t/m_a.jpg';
  const userId = String(new ObjectId());
  const destroyed = [];
  const memories = fakeMemoriesCollection([
    { legacyId: 'm1', note: 'íntimo', photos: [photo], updatedAt: '2027-01-10T10:00:00.000Z', serverUpdatedAt: '2027-01-10T10:00:00.000Z' },
  ]);
  const res = response();
  await handlerWith({ memories, destroyed, userId })({
    method: 'POST',
    query: { tripId: 'x' },
    body: { memories: [{ id: 'm1', note: '', photos: [], deletedAt: '2027-01-10T11:59:00.000Z', deletedBy: 'this-device', dirty: true, serverUpdatedAt: '2027-01-10T10:00:00.000Z' }] },
  }, res);

  assert.equal(res.statusCode, 200);
  const [tombstone] = res.body.memories;
  assert.equal(tombstone.deletedAt, '2027-01-10T11:59:00.000Z');
  assert.equal(tombstone.deletedBy, userId);
  assert.equal(tombstone.note, '');
  assert.equal(memories.writes.length, 1);
  assert.equal(memories.writes[0].update.$set.note, '');
  assert.deepEqual(memories.writes[0].update.$set.photos, []);
  assert.deepEqual(destroyed[0].urls, [photo]);
});

test('trip sync: purga lápidas de más de 90 días', async () => {
  const memories = fakeMemoriesCollection([
    { legacyId: 'viejo', deletedAt: '2026-09-01T00:00:00.000Z', serverUpdatedAt: '2026-09-01T00:00:00.000Z' },
  ]);
  const res = response();
  await handlerWith({ memories })({ method: 'POST', query: { tripId: 'x' }, body: { memories: [] } }, res);

  assert.deepEqual(res.body.memories, []);
  assert.equal(memories.deletes.length, 1);
  assert.deepEqual(memories.deletes[0].$and[0].legacyId, { $in: ['viejo'] });
});

test('trip sync: si la limpieza de Cloudinary falla, el sync igual responde 200', async () => {
  const memories = fakeMemoriesCollection([]);
  const handler = createTripSyncHandler({
    applyCors: () => false,
    requireTripRole: async () => ({ user: { userId: 'u' }, role: 'owner' }),
    getMemoriesCollection: async () => memories,
    getTripStatesCollection: async () => ({ async findOne() { return null; }, async updateOne() {} }),
    getMediaAssetsCollection: async () => { throw new Error('mongo caído'); },
    getCloudinary: () => null,
    ensureTripSyncIndexes: async () => {},
    toObjectId: () => new ObjectId(),
    logger: { warn() {} },
  });
  const res = response();
  await handler({ method: 'POST', query: { tripId: 'x' }, body: { memories: [{ id: 'n', note: 'nuevo', dirty: true }] } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.memories[0].note, 'nuevo');
});
