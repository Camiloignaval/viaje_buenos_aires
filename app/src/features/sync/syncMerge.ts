// Fusión del lado del teléfono (Épica 5). Funciones puras: mismo input, mismo
// output siempre. No tocan red ni storage.
//
// La fusión de verdad vive en el servidor (src/sync/syncMerge.js, con orden de
// servidor y lápidas). Acá solo se RECONCILIA su respuesta con lo que pasó en
// el teléfono mientras viajaba la red: el reloj del teléfono nunca decide.

import { ChapterStatus } from "@/features/story/engine/storyProgress";
import type { ChapterStatuses, ChapterStatusValue } from "@/features/story/engine/types";
import type { Memory, PhotoTombstone } from "@/features/album/data/types";

const STATUS_RANK: Record<ChapterStatusValue, number> = {
  [ChapterStatus.LOCKED]: 0,
  [ChapterStatus.AVAILABLE]: 1,
  [ChapterStatus.STARTED]: 2,
  [ChapterStatus.COMPLETED]: 3,
};

/**
 * Fusiona dos mapas de estado de capítulos. Un estado nunca retrocede: fusionar
 * es quedarse, por capítulo, con el estado más avanzado de los dos.
 */
export function mergeChapterStatuses(
  a: ChapterStatuses = {},
  b: ChapterStatuses = {},
): ChapterStatuses {
  const merged: ChapterStatuses = {};
  const chapterIds = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const id of chapterIds) {
    const statusA = a[id];
    const statusB = b[id];
    if (!statusA) {
      merged[id] = statusB;
    } else if (!statusB) {
      merged[id] = statusA;
    } else {
      merged[id] =
        (STATUS_RANK[statusB] ?? 0) > (STATUS_RANK[statusA] ?? 0)
          ? statusB
          : statusA;
    }
  }
  return merged;
}

export function isTombstone(memory: Pick<Memory, "deletedAt"> | undefined | null): boolean {
  return Boolean(memory && typeof memory.deletedAt === "string" && memory.deletedAt);
}

function unionPhotoTombstones(a: PhotoTombstone[] = [], b: PhotoTombstone[] = []): PhotoTombstone[] {
  const byPhoto = new Map<string, PhotoTombstone>();
  for (const entry of [...a, ...b]) {
    if (!entry?.photo) continue;
    const existing = byPhoto.get(entry.photo);
    if (!existing || entry.deletedAt < existing.deletedAt) byPhoto.set(entry.photo, entry);
  }
  return [...byPhoto.values()];
}

/**
 * Reconciliación tras un sync. `server` es la respuesta fusionada del servidor,
 * `sent` la foto de lo local que se mandó y `current` lo local de AHORA.
 *  - Lo que no cambió desde que se mandó ⇒ gana la versión del servidor.
 *  - Lo que la persona cambió mientras viajaba la red ⇒ se conserva local
 *    (sigue `dirty` y gana en el próximo sync), salvo que el servidor diga que
 *    se borró: la lápida gana siempre. Las lápidas de foto se unen.
 *  - Lo que el servidor ya conocía, no cambió y ya no devuelve ⇒ fue purgado
 *    (lápida vencida): se suelta también acá.
 */
export function reconcileWithServer(server: Memory[], sent: Memory[], current: Memory[]): Memory[] {
  const serverById = new Map(server.map((memory) => [memory.id, memory]));
  const sentById = new Map(sent.map((memory) => [memory.id, JSON.stringify(memory)]));
  const result = new Map<string, Memory>(server.map((memory) => [memory.id, memory]));

  for (const local of current) {
    const remote = serverById.get(local.id);
    const sentJson = sentById.get(local.id);
    const changedSinceSend = sentJson === undefined || sentJson !== JSON.stringify(local);

    if (!changedSinceSend) {
      if (remote) continue;
      if (local.serverUpdatedAt && local.dirty === false) continue; // purgado en el servidor
      result.set(local.id, local);
      continue;
    }

    if (remote && isTombstone(remote)) continue; // borrado para todos
    if (remote && !isTombstone(local) && (remote.photoTombstones?.length ?? 0) > 0) {
      const tombstones = unionPhotoTombstones(local.photoTombstones, remote.photoTombstones);
      const removed = new Set(tombstones.map((entry) => entry.photo));
      result.set(local.id, {
        ...local,
        photos: (local.photos ?? []).filter((photo) => !removed.has(photo)),
        photoTombstones: tombstones,
      });
      continue;
    }
    result.set(local.id, local);
  }

  return [...result.values()];
}
