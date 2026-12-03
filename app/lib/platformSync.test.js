import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import {
  clientMemoryToDocument,
  isSemanticMemoryDocument,
  mergeTripSyncState,
  nonSemanticMemoryFilter,
  normalizeClientMemories,
  publicTripSyncState,
} from './platformSync.js';

test('normalizeClientMemories usa legacyId o id y mantiene compatibilidad local', () => {
  const memories = normalizeClientMemories([
    { id: 'local-1', chapterId: 'chapter-1', note: 'hola', photos: ['p1'], videos: ['v1'] },
    { legacyId: 'legacy-2', id: 'otro', note: 'legacy gana' },
    { note: 'sin id' },
  ]);

  assert.equal(memories.length, 2);
  assert.equal(memories[0].id, 'local-1');
  assert.equal(memories[0].legacyId, 'local-1');
  assert.equal(memories[1].id, 'legacy-2');
});

test('mergeTripSyncState fusiona chapterStatuses sin retroceder', () => {
  const merged = mergeTripSyncState({
    incomingChapterStatuses: { 'chapter-1': 'started' },
    remoteTripState: { chapterStatuses: { 'chapter-1': 'completed', 'chapter-2': 'started' } },
  });

  assert.deepEqual(merged.chapterStatuses, {
    'chapter-1': 'completed',
    'chapter-2': 'started',
  });
});

test('mergeTripSyncState evita duplicados por tripId + legacyId y gana la Memoria más reciente', () => {
  const merged = mergeTripSyncState({
    incomingMemories: [{ id: 'm1', note: 'local viejo', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
    remoteMemories: [{ legacyId: 'm1', note: 'server nuevo', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }],
  });

  assert.equal(merged.memories.length, 1);
  assert.equal(merged.memories[0].id, 'm1');
  assert.equal(merged.memories[0].note, 'server nuevo');
});

test('clientMemoryToDocument guarda tripId ObjectId y legacyId separado del id local', () => {
  const tripId = new ObjectId();
  const doc = clientMemoryToDocument({ id: 'local-1', note: 'recuerdo' }, tripId);

  assert.equal(String(doc.tripId), String(tripId));
  assert.equal(doc.legacyId, 'local-1');
  assert.equal(doc.note, 'recuerdo');
});

test('publicTripSyncState devuelve Memorias compatibles con el cliente local sin _id ni tripId', () => {
  const state = publicTripSyncState({
    chapterStatuses: { 'chapter-1': 'completed' },
    memories: [{ id: 'm1', legacyId: 'm1', tripId: new ObjectId(), note: 'queda', photos: [], videos: [], favorite: false, archived: false }],
  });

  assert.deepEqual(Object.keys(state.memories[0]).sort(), [
    'activityId',
    'archived',
    'chapterId',
    'createdAt',
    'deletedAt',
    'deletedBy',
    'dirty',
    'favorite',
    'id',
    'note',
    'photoTombstones',
    'photos',
    'serverUpdatedAt',
    'storyId',
    'updatedAt',
    'videos',
  ].sort());
  assert.equal(state.memories[0].id, 'm1');
  assert.equal(state.memories[0].dirty, false);
});

test('mergeTripSyncState: orden de servidor con relojes desfasados y fotos huérfanas', () => {
  const photo = 'https://res.cloudinary.com/demo/image/upload/v1/alaia/trips/t/m_1.jpg';
  const kept = 'https://res.cloudinary.com/demo/image/upload/v1/alaia/trips/t/m_2.jpg';
  const merged = mergeTripSyncState({
    incomingMemories: [
      // Reloj del teléfono atrasado un año, pero es una edición real (dirty).
      { id: 'm1', note: 'nueva', photos: [kept], updatedAt: '2025-01-01T00:00:00.000Z', serverUpdatedAt: '2026-01-02T00:00:00.000Z', dirty: true,
        photoTombstones: [{ photo, deletedAt: '2025-01-01T00:00:00.000Z', deletedBy: 'device' }] },
    ],
    remoteMemories: [
      { legacyId: 'm1', note: 'vieja', photos: [photo, kept], updatedAt: '2026-01-02T00:00:00.000Z', serverUpdatedAt: '2026-01-02T00:00:00.000Z' },
    ],
    now: '2026-01-03T00:00:00.000Z',
    actor: 'user-1',
  });

  assert.equal(merged.memories[0].note, 'nueva');
  assert.equal(merged.memories[0].serverUpdatedAt, '2026-01-03T00:00:00.000Z');
  assert.deepEqual(merged.changedIds, ['m1']);
  assert.deepEqual(merged.removedPhotos, [photo]);
});

test('clientMemoryToDocument guarda lápidas sin contenido y nunca persiste dirty', () => {
  const doc = clientMemoryToDocument({ id: 'm1', deletedAt: '2026-01-01T00:00:00.000Z', deletedBy: 'u1', dirty: true }, new ObjectId());
  assert.equal(doc.deletedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(doc.deletedBy, 'u1');
  assert.equal('dirty' in doc, false);
});

test('la partición semántica se reconoce por discriminador o prefijo reservado', () => {
  assert.equal(isSemanticMemoryDocument({ recordKind: 'alaia_memory_record_v1', legacyId: 'otro' }), true);
  assert.equal(isSemanticMemoryDocument({ legacyId: `semantic-v1:mk1_${'a'.repeat(64)}` }), true);
  assert.equal(isSemanticMemoryDocument({ legacyId: 'album-1', note: 'legacy' }), false);
  assert.deepEqual(nonSemanticMemoryFilter({ tripId: 'trip-1' }), {
    $and: [
      { tripId: 'trip-1' },
      { recordKind: { $ne: 'alaia_memory_record_v1' } },
      { legacyId: { $not: /^semantic-v1:/ } },
    ],
  });
  assert.deepEqual(nonSemanticMemoryFilter({ tripId: 'trip-1', legacyId: 'album-1' }), {
    $and: [
      { tripId: 'trip-1', legacyId: 'album-1' },
      { recordKind: { $ne: 'alaia_memory_record_v1' } },
      { legacyId: { $not: /^semantic-v1:/ } },
    ],
  });
});

test('Album Sync ignora records semánticos remotos e ids semánticos entrantes', () => {
  const merged = mergeTripSyncState({
    incomingMemories: [
      { id: `semantic-v1:mk1_${'b'.repeat(64)}`, note: 'intento' },
      { id: 'album-local', note: 'válido' },
    ],
    remoteMemories: [
      { recordKind: 'alaia_memory_record_v1', legacyId: `semantic-v1:mk1_${'a'.repeat(64)}`, meaning: { text: 'privado' } },
      { legacyId: 'album-remote', note: 'visible' },
    ],
  });

  assert.deepEqual(merged.memories.map((memory) => memory.id).sort(), ['album-local', 'album-remote']);
  assert.doesNotMatch(JSON.stringify(merged), /privado|intento|semantic-v1/);
  assert.equal(clientMemoryToDocument({ id: `semantic-v1:mk1_${'c'.repeat(64)}` }, new ObjectId()), null);
});
