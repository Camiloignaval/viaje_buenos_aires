// Fusiona el estado local con el estado remoto de una historia (Épica 5 —
// Persistencia Real). Funciones puras: mismo input, mismo output siempre. No
// tocan red ni storage — las usan `routes/alaia/sync.js` (legacy por token) y
// `lib/platformSync.js` (viaje conectado). El servidor es el único punto de
// verdad de la fusión.
//
// No es un CRDT ni resuelve conflictos campo por campo: es la estrategia más
// simple que sigue siendo correcta para una app personal de pocas personas.
//
// Orden de servidor (Auditoría 2026-12): el reloj del teléfono NO decide los
// conflictos. Cada versión aceptada recibe `serverUpdatedAt` con el reloj del
// servidor; el cliente marca `dirty: true` lo que cambió localmente desde su
// última versión conocida (`serverUpdatedAt` = su revisión base). Reglas:
//   1. Una lápida (`deletedAt`) gana siempre: borrar es para todos y no se
//      deshace (Art. 11). La lápida no conserva nota ni fotos.
//   2. Una copia `dirty` gana sobre lo guardado: llegó después al servidor.
//   3. Una copia limpia (`dirty: false`) nunca pisa lo guardado.
//   4. Cliente viejo (sin `dirty`): se conserva el criterio histórico por
//      `updatedAt` del cliente, para no romper despliegues mezclados.
//   5. Las lápidas de foto (`photoTombstones`) se unen siempre: una foto quitada
//      no vuelve por una copia vieja.
//   6. Una copia limpia que el servidor ya conoció (`serverUpdatedAt`) pero que
//      ya no existe fue purgada (lápida de más de 90 días): no se resucita.

import { ChapterStatus } from '../story/storyProgress/storyProgress.js';

const STATUS_RANK = {
  [ChapterStatus.LOCKED]: 0,
  [ChapterStatus.AVAILABLE]: 1,
  [ChapterStatus.STARTED]: 2,
  [ChapterStatus.COMPLETED]: 3,
};

export const TOMBSTONE_RETENTION_DAYS = 90;

/**
 * Fusiona dos mapas de estado de capítulos. Un estado nunca retrocede (regla
 * ya existente en storyProgress.js: Started/Completed son "pegajosos") — fusionar
 * es simplemente quedarse, por capítulo, con el estado más avanzado de los dos.
 */
export function mergeChapterStatuses(a = {}, b = {}) {
  const merged = {};
  const chapterIds = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const id of chapterIds) {
    const statusA = a[id];
    const statusB = b[id];
    if (!statusA) {
      merged[id] = statusB;
    } else if (!statusB) {
      merged[id] = statusA;
    } else {
      merged[id] = (STATUS_RANK[statusB] ?? 0) > (STATUS_RANK[statusA] ?? 0) ? statusB : statusA;
    }
  }
  return merged;
}

function lastUpdate(memory) {
  return memory.updatedAt ?? memory.createdAt ?? '';
}

/**
 * Un cliente viejo que recibió una copia sellada y la editó conserva
 * `dirty: false` (la propaga con el spread) pero cambia `updatedAt`. Si su base
 * es la revisión actual del servidor (incluido "sin sello": documento legacy
 * que nadie reescribió desde el despliegue), nadie escribió en el medio: es
 * una edición legítima y no puede revertir la de otro. Toda escritura aceptada
 * sella, así que una base vieja nunca coincide.
 */
function editedOnCurrentBase(memory, existing) {
  return (memory.serverUpdatedAt ?? null) === (existing.serverUpdatedAt ?? null)
    && lastUpdate(memory) !== lastUpdate(existing);
}

export function isTombstone(memory) {
  return Boolean(memory && typeof memory.deletedAt === 'string' && memory.deletedAt);
}

function photoTombstonesOf(memory) {
  return Array.isArray(memory?.photoTombstones)
    ? memory.photoTombstones.filter((entry) => entry && typeof entry.photo === 'string' && entry.photo)
    : [];
}

/** Une las lápidas de foto de dos versiones (por foto, queda la más antigua). */
export function unionPhotoTombstones(a = [], b = []) {
  const byPhoto = new Map();
  for (const entry of [...a, ...b]) {
    if (!entry || typeof entry.photo !== 'string' || !entry.photo) continue;
    const existing = byPhoto.get(entry.photo);
    if (!existing || String(entry.deletedAt ?? '') < String(existing.deletedAt ?? '')) {
      byPhoto.set(entry.photo, entry);
    }
  }
  return [...byPhoto.values()];
}

function withPhotoTombstones(memory, tombstones) {
  if (tombstones.length === 0) return memory;
  const removed = new Set(tombstones.map((entry) => entry.photo));
  return {
    ...memory,
    photos: (memory.photos ?? []).filter((photo) => !removed.has(photo)),
    photoTombstones: tombstones,
  };
}

/** Una lápida no conserva el contenido del recuerdo: borrar es borrar. */
export function toTombstone(memory, { deletedAt = memory.deletedAt, deletedBy = memory.deletedBy ?? null } = {}) {
  const tombstone = {
    id: memory.id,
    storyId: memory.storyId ?? null,
    chapterId: memory.chapterId ?? null,
    activityId: memory.activityId ?? null,
    note: '',
    photos: [],
    videos: [],
    favorite: false,
    archived: false,
    createdAt: memory.createdAt ?? deletedAt,
    updatedAt: memory.updatedAt ?? deletedAt,
    deletedAt,
    deletedBy,
    photoTombstones: [],
  };
  if (memory.serverUpdatedAt !== undefined) tombstone.serverUpdatedAt = memory.serverUpdatedAt;
  if (memory.dirty !== undefined) tombstone.dirty = memory.dirty;
  return tombstone;
}

/** Sello estrictamente posterior al anterior (dos escrituras en el mismo ms). */
export function nextServerStamp(now, previous) {
  if (typeof previous === 'string' && previous && now <= previous) {
    const prevMs = Date.parse(previous);
    if (Number.isFinite(prevMs)) return new Date(prevMs + 1).toISOString();
  }
  return now;
}

export function tombstoneCutoff(now, days = TOMBSTONE_RETENTION_DAYS) {
  const nowMs = Date.parse(now);
  return new Date((Number.isFinite(nowMs) ? nowMs : Date.now()) - days * 24 * 60 * 60 * 1000).toISOString();
}

function expired(isoDate, cutoff) {
  return typeof isoDate === 'string' && isoDate !== '' && isoDate < cutoff;
}

/** Quita lápidas (de recuerdo y de foto) más viejas que `days` días. */
export function purgeExpiredTombstones(memories = [], now = new Date().toISOString(), days = TOMBSTONE_RETENTION_DAYS) {
  const cutoff = tombstoneCutoff(now, days);
  return memories
    .filter((memory) => !(isTombstone(memory) && expired(memory.deletedAt, cutoff)))
    .map((memory) => {
      if (!Array.isArray(memory.photoTombstones)) return memory;
      const kept = memory.photoTombstones.filter((entry) => !expired(entry?.deletedAt, cutoff));
      return kept.length === memory.photoTombstones.length ? memory : { ...memory, photoTombstones: kept };
    });
}

/**
 * Fusión con orden de servidor. `incoming` es lo que manda un dispositivo y
 * `stored` lo que el servidor ya tiene. Devuelve la lista fusionada, los ids
 * que cambiaron respecto de `stored` (los únicos que hay que escribir) y los
 * ids de lápidas vencidas que se purgaron.
 *
 * `actor` (opcional): quién escribe; si llega, firma `deletedBy` de las
 * lápidas nuevas con la identidad del servidor en vez de la del cliente.
 */
export function mergeMemoriesDetailed(incoming = [], stored = [], { now = new Date().toISOString(), actor = null } = {}) {
  const storedById = new Map();
  for (const memory of stored) {
    if (memory && typeof memory.id === 'string') storedById.set(memory.id, memory);
  }
  const result = new Map(storedById);
  const changed = new Set();

  const accept = (memory, previous) => {
    let next = { ...memory, dirty: false, serverUpdatedAt: nextServerStamp(now, previous?.serverUpdatedAt) };
    if (isTombstone(next)) {
      next = toTombstone(next, { deletedAt: next.deletedAt, deletedBy: actor ?? next.deletedBy ?? null });
    }
    result.set(memory.id, next);
    changed.add(memory.id);
  };

  for (const memory of incoming) {
    if (!memory || typeof memory.id !== 'string' || !memory.id) continue;
    const existing = storedById.get(memory.id);

    if (!existing) {
      // Regla 6: el servidor ya la conoció, ya no está y la copia no trae
      // cambios ⇒ era una lápida purgada. No se resucita.
      if (memory.dirty === false && memory.serverUpdatedAt) continue;
      accept(withPhotoTombstones(memory, photoTombstonesOf(memory)), null);
      continue;
    }

    // Regla 1: la lápida gana siempre (y una vez guardada, no se reescribe).
    if (isTombstone(existing)) continue;
    if (isTombstone(memory)) {
      accept(memory, existing);
      continue;
    }

    const tombstones = unionPhotoTombstones(photoTombstonesOf(existing), photoTombstonesOf(memory));
    const incomingWins = memory.dirty === undefined
      ? lastUpdate(memory) > lastUpdate(existing) // Regla 4 (cliente viejo)
      : memory.dirty === true || editedOnCurrentBase(memory, existing); // Reglas 2 y 3

    if (incomingWins) {
      accept(withPhotoTombstones(memory, tombstones), existing);
    } else if (tombstones.length !== photoTombstonesOf(existing).length) {
      // Lo guardado gana, pero una lápida de foto nueva igual se respeta (5).
      accept(withPhotoTombstones(existing, tombstones), existing);
    }
  }

  // Lápidas vencidas: se purgan del resultado (quien persiste las borra).
  const merged = purgeExpiredTombstones([...result.values()], now);
  const keptIds = new Set(merged.map((memory) => memory.id));
  const purgedIds = [...result.keys()].filter((id) => !keptIds.has(id));
  return { memories: merged, changed, purgedIds };
}

/**
 * Fusiona dos listas de Memorias por `id` (incoming = dispositivo, stored =
 * servidor). Ver reglas arriba. Mantiene la firma histórica para el flujo
 * legacy `/api/alaia/sync`, que guarda la lista entera.
 */
export function mergeMemories(incoming = [], stored = [], options = {}) {
  return mergeMemoriesDetailed(incoming, stored, options).memories;
}
