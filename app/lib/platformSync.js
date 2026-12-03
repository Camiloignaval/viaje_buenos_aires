import { isTombstone, mergeChapterStatuses, mergeMemoriesDetailed } from '../src/sync/syncMerge.js';
import { toObjectId } from './platformMongo.js';
import {
  SEMANTIC_MEMORY_LEGACY_PREFIX,
  SEMANTIC_MEMORY_RECORD_KIND,
} from './platformMemory.js';

const SEMANTIC_CONTRACT_FIELDS = new Set([
  'recordKind', 'memoryKey', 'identityVersion', 'owner', 'tripRef', 'storyRef',
  'decisionRef', 'editorialRef', 'evidence', 'meaning', 'state', 'retention', 'origin',
]);

function asPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function cleanArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()) : [];
}

function timestamp(memory) {
  return memory.updatedAt ?? memory.createdAt ?? new Date(0).toISOString();
}

export function normalizeChapterStatuses(input = {}) {
  return Object.fromEntries(
    Object.entries(asPlainObject(input)).filter(([chapterId, status]) => chapterId && typeof status === 'string' && status.trim())
  );
}

export function isSemanticMemoryDocument(value = {}) {
  const memory = asPlainObject(value);
  return memory.recordKind === SEMANTIC_MEMORY_RECORD_KIND
    || String(memory.legacyId ?? memory.id ?? '').startsWith(SEMANTIC_MEMORY_LEGACY_PREFIX);
}

export function isSemanticMemoryWrite(value = {}) {
  const memory = asPlainObject(value);
  return isSemanticMemoryDocument(memory)
    || Object.keys(memory).some((key) => SEMANTIC_CONTRACT_FIELDS.has(key));
}

export function nonSemanticMemoryFilter(filter = {}) {
  return {
    $and: [
      { ...filter },
      { recordKind: { $ne: SEMANTIC_MEMORY_RECORD_KIND } },
      { legacyId: { $not: /^semantic-v1:/ } },
    ],
  };
}

function optionalIsoString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function cleanPhotoTombstones(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry) => entry && typeof entry.photo === 'string' && entry.photo.trim())
    .map((entry) => ({
      photo: entry.photo.trim(),
      deletedAt: optionalIsoString(entry.deletedAt) ?? new Date().toISOString(),
      deletedBy: typeof entry.deletedBy === 'string' ? entry.deletedBy : null,
    }));
}

export function normalizeClientMemory(memory = {}) {
  if (isSemanticMemoryWrite(memory)) return null;
  const legacyId = String(memory.legacyId ?? memory.id ?? '').trim();
  if (!legacyId) return null;

  const now = new Date().toISOString();
  const createdAt = memory.createdAt ?? memory.updatedAt ?? now;
  const updatedAt = memory.updatedAt ?? createdAt;

  const normalized = {
    id: legacyId,
    legacyId,
    storyId: typeof memory.storyId === 'string' ? memory.storyId : null,
    chapterId: typeof memory.chapterId === 'string' ? memory.chapterId : null,
    activityId: memory.activityId ?? null,
    note: typeof memory.note === 'string' ? memory.note : '',
    photos: cleanArray(memory.photos),
    videos: cleanArray(memory.videos),
    favorite: Boolean(memory.favorite),
    archived: Boolean(memory.archived),
    createdAt,
    updatedAt,
    // Orden de servidor: revisión base que conoce el cliente (o sello guardado).
    serverUpdatedAt: optionalIsoString(memory.serverUpdatedAt),
    deletedAt: optionalIsoString(memory.deletedAt),
    deletedBy: typeof memory.deletedBy === 'string' ? memory.deletedBy : null,
    photoTombstones: cleanPhotoTombstones(memory.photoTombstones),
  };
  // `dirty` solo lo manda un cliente nuevo; ausente ⇒ cliente viejo (regla 4).
  if (typeof memory.dirty === 'boolean') normalized.dirty = memory.dirty;
  return normalized;
}

export function normalizeClientMemories(memories = []) {
  if (!Array.isArray(memories)) return [];
  return memories.map(normalizeClientMemory).filter(Boolean);
}

export function memoryDocumentToClientMemory(doc = {}) {
  if (isSemanticMemoryDocument(doc)) return null;
  const legacyId = String(doc.legacyId ?? '').trim();
  // Lo guardado nunca está "dirty": se descarta aunque venga en el documento.
  const { dirty: _ignored, ...rest } = doc;
  return normalizeClientMemory({
    ...rest,
    id: legacyId,
    legacyId,
  });
}

export function clientMemoryToDocument(memory, tripId) {
  const normalized = normalizeClientMemory(memory);
  if (!normalized) return null;
  return {
    tripId: toObjectId(tripId, 'tripId'),
    legacyId: normalized.legacyId,
    storyId: normalized.storyId,
    chapterId: normalized.chapterId,
    activityId: normalized.activityId,
    note: normalized.note,
    photos: normalized.photos,
    videos: normalized.videos,
    favorite: normalized.favorite,
    archived: normalized.archived,
    createdAt: normalized.createdAt,
    updatedAt: normalized.updatedAt,
    serverUpdatedAt: normalized.serverUpdatedAt,
    deletedAt: normalized.deletedAt,
    deletedBy: normalized.deletedBy,
    photoTombstones: normalized.photoTombstones,
  };
}

function livePhotos(memories) {
  const photos = new Set();
  for (const memory of memories) {
    if (isTombstone(memory)) continue;
    for (const photo of memory.photos ?? []) photos.add(photo);
  }
  return photos;
}

/**
 * Fusiona lo que manda un dispositivo con lo guardado, con orden de servidor
 * (ver src/sync/syncMerge.js). Devuelve además:
 *  - `changedIds`: los únicos recuerdos que hay que escribir;
 *  - `purgedIds`: lápidas vencidas (>90 días) que hay que borrar;
 *  - `removedPhotos`: URLs que estaban vivas en el servidor y ya no referencia
 *    ningún recuerdo del viaje (candidatas a borrarse de Cloudinary).
 */
export function mergeTripSyncState({
  incomingChapterStatuses = {},
  incomingMemories = [],
  remoteTripState = null,
  remoteMemories = [],
  now = new Date().toISOString(),
  actor = null,
} = {}) {
  const mergedChapterStatuses = mergeChapterStatuses(
    normalizeChapterStatuses(incomingChapterStatuses),
    normalizeChapterStatuses(remoteTripState?.chapterStatuses)
  );

  const localMemories = normalizeClientMemories(incomingMemories);
  const serverMemories = remoteMemories.map(memoryDocumentToClientMemory).filter(Boolean);
  const { memories, changed, purgedIds } = mergeMemoriesDetailed(localMemories, serverMemories, { now, actor });
  const mergedMemories = memories.sort((a, b) => timestamp(a).localeCompare(timestamp(b)));

  const stillLive = livePhotos(mergedMemories);
  const removedPhotos = [...livePhotos(serverMemories)].filter((photo) => !stillLive.has(photo));

  return {
    chapterStatuses: mergedChapterStatuses,
    memories: mergedMemories,
    changedIds: [...changed],
    purgedIds,
    removedPhotos,
  };
}

export function publicTripSyncState(state) {
  return {
    chapterStatuses: state.chapterStatuses,
    memories: state.memories.map(({
      id, storyId, chapterId, activityId, note, photos, videos, favorite, archived, createdAt, updatedAt,
      serverUpdatedAt, deletedAt, deletedBy, photoTombstones,
    }) => ({
      id,
      storyId,
      chapterId,
      activityId,
      note,
      photos,
      videos,
      favorite,
      archived,
      createdAt,
      updatedAt,
      serverUpdatedAt: serverUpdatedAt ?? null,
      deletedAt: deletedAt ?? null,
      deletedBy: deletedBy ?? null,
      photoTombstones: photoTombstones ?? [],
      // Lo que devuelve el servidor es, por definición, la versión aceptada.
      dirty: false,
    })),
  };
}

// Índice único PARCIAL: `memories` comparte colección con documentos legacy
// (sin tripId/legacyId) que con un índice único total chocaban entre sí
// (todos indexados como {null, null}). Nombre explícito para no colisionar
// con el índice viejo `tripId_1_legacyId_1`, que hay que borrar a mano en
// Atlas si existe.
export const TRIP_LEGACY_UNIQUE_INDEX = Object.freeze({
  key: { tripId: 1, legacyId: 1 },
  options: {
    name: 'trip_legacy_unique_partial',
    unique: true,
    partialFilterExpression: { tripId: { $exists: true }, legacyId: { $exists: true } },
  },
});

let tripSyncIndexesPromise = null;

// Memoizado por proceso (una vez por cold start, no en cada /sync) y
// best-effort: si Mongo rechaza el índice (p. ej. conflicto con el viejo), se
// avisa y la sincronización sigue funcionando.
export function ensureTripSyncIndexes({ tripStates, memories }, { logger = console } = {}) {
  if (!tripSyncIndexesPromise) {
    tripSyncIndexesPromise = Promise.all([
      tripStates.createIndex({ tripId: 1 }, { unique: true }),
      memories.createIndex(TRIP_LEGACY_UNIQUE_INDEX.key, TRIP_LEGACY_UNIQUE_INDEX.options),
    ])
      .then(() => undefined)
      .catch((error) => {
        logger.warn('[platformSync] No se pudieron asegurar los índices de sync:', error?.message ?? error);
      });
  }
  return tripSyncIndexesPromise;
}

export function resetTripSyncIndexesForTests() {
  tripSyncIndexesPromise = null;
}
