// Crea, lee, marca favorita y borra (con lápida) Memorias (modelo unificado, sin campo `type`),
// namespaced por storyId, en un storage inyectable (por defecto, localStorage).
// Port TS 1:1 de memory/memoryStore.js. Solo guarda metadata: los bytes de las
// fotos viven en photoStore.ts (IndexedDB).

import type { KeyValueStorage, Memory } from "./types";

export function memoriesKey(storyId: string): string {
  return `alaia:memories:${storyId}`;
}

function getDefaultStorage(): KeyValueStorage {
  return window.localStorage;
}

function loadRaw(storyId: string, storage: KeyValueStorage): Memory[] {
  const raw = storage.getItem(memoriesKey(storyId));
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Memory[]) : [];
  } catch {
    return [];
  }
}

/**
 * Guarda las Memorias. Nunca lanza (un storage lleno o en modo privado no rompe
 * la experiencia), pero devuelve si la escritura se hizo: quien guarda algo que
 * la persona escribió necesita saberlo para no borrarle lo que estaba escribiendo.
 */
function saveRaw(
  storyId: string,
  memories: Memory[],
  storage: KeyValueStorage,
): boolean {
  try {
    storage.setItem(memoriesKey(storyId), JSON.stringify(memories));
    return true;
  } catch {
    return false;
  }
}

interface CreateNoteMemoryOptions {
  photos?: string[];
  storage?: KeyValueStorage;
}

/**
 * Crea una Memoria con nota y, opcionalmente, fotos ya guardadas en photoStore.ts
 * (`photos` es un array de ids — la primera es la principal).
 */
export function createNoteMemory(
  storyId: string,
  chapterId: string,
  activityId: string | null,
  note: string,
  options: CreateNoteMemoryOptions = {},
): Memory {
  return createNoteMemoryReporting(storyId, chapterId, activityId, note, options).memory;
}

/**
 * Igual que `createNoteMemory`, pero informa si el recuerdo quedó guardado en el
 * teléfono (`saved: false` ⇒ el storage rechazó la escritura: cuota llena, modo
 * privado…). Así la UI conserva lo que la persona estaba escribiendo.
 */
export function createNoteMemoryReporting(
  storyId: string,
  chapterId: string,
  activityId: string | null,
  note: string,
  { photos = [], storage = getDefaultStorage() }: CreateNoteMemoryOptions = {},
): { memory: Memory; saved: boolean } {
  const memories = loadRaw(storyId, storage);
  const now = new Date().toISOString();
  const memory: Memory = {
    id: crypto.randomUUID(),
    storyId,
    chapterId,
    activityId: activityId ?? null,
    note,
    photos,
    videos: [],
    favorite: false,
    archived: false,
    createdAt: now,
    updatedAt: now,
    serverUpdatedAt: null,
    dirty: true,
  };
  memories.push(memory);
  const saved = saveRaw(storyId, memories, storage);
  return { memory, saved };
}

/** ¿Es una lápida (recuerdo borrado para todos)? */
export function isDeletedMemory(memory: Pick<Memory, "deletedAt">): boolean {
  return typeof memory.deletedAt === "string" && memory.deletedAt !== "";
}

/**
 * Devuelve las Memorias de una historia. Oculta las borradas (lápidas) y las
 * archivadas (legacy) salvo que se pida lo contrario: el sync necesita ver todo.
 */
export function loadMemories(
  storyId: string,
  storage: KeyValueStorage = getDefaultStorage(),
  {
    includeArchived = false,
    includeDeleted = false,
  }: { includeArchived?: boolean; includeDeleted?: boolean } = {},
): Memory[] {
  return loadRaw(storyId, storage).filter(
    (memory) =>
      (includeDeleted || !isDeletedMemory(memory)) && (includeArchived || !memory.archived),
  );
}

/** Todas las Memorias tal como están guardadas (lápidas y archivadas incluidas). */
export function loadAllMemoriesForSync(
  storyId: string,
  storage: KeyValueStorage = getDefaultStorage(),
): Memory[] {
  return loadRaw(storyId, storage);
}

/** Invierte el estado de favorita. Devuelve la Memoria actualizada, o null si no existe. */
export function toggleFavorite(
  storyId: string,
  memoryId: string,
  storage: KeyValueStorage = getDefaultStorage(),
): Memory | null {
  const memories = loadRaw(storyId, storage);
  const updated = memories.map((memory) =>
    memory.id === memoryId && !isDeletedMemory(memory)
      ? { ...memory, favorite: !memory.favorite, updatedAt: new Date().toISOString(), dirty: true }
      : memory,
  );
  saveRaw(storyId, updated, storage);
  const result = updated.find((memory) => memory.id === memoryId) ?? null;
  return result && !isDeletedMemory(result) ? result : null;
}

/** Quién borró, visto desde este teléfono. El servidor lo reemplaza por la sesión. */
export const LOCAL_DELETED_BY = "this-device";

/**
 * Borra de verdad un recuerdo (Art. 11): lo reemplaza por una lápida sin nota
 * ni fotos, que el sync propaga a todos los miembros y que gana sobre
 * cualquier edición. No se puede deshacer. Devuelve las fotos que tenía (para
 * que quien llama borre los Blob locales), o null si no existía.
 */
export function deleteMemory(
  storyId: string,
  memoryId: string,
  storage: KeyValueStorage = getDefaultStorage(),
  { deletedBy = LOCAL_DELETED_BY }: { deletedBy?: string } = {},
): { removedPhotos: string[] } | null {
  const memories = loadRaw(storyId, storage);
  const target = memories.find((memory) => memory.id === memoryId);
  if (!target || isDeletedMemory(target)) return null;
  const now = new Date().toISOString();
  const tombstone: Memory = {
    id: target.id,
    storyId: target.storyId,
    chapterId: target.chapterId,
    activityId: target.activityId ?? null,
    note: "",
    photos: [],
    videos: [],
    favorite: false,
    archived: false,
    createdAt: target.createdAt,
    updatedAt: now,
    serverUpdatedAt: target.serverUpdatedAt ?? null,
    dirty: true,
    deletedAt: now,
    deletedBy,
    photoTombstones: [],
  };
  saveRaw(
    storyId,
    memories.map((memory) => (memory.id === memoryId ? tombstone : memory)),
    storage,
  );
  return { removedPhotos: [...(target.photos ?? [])] };
}

/**
 * Quita una foto de un recuerdo. Si ya era compartida (URL remota), deja una
 * lápida de foto para que ninguna copia vieja la traiga de vuelta y el
 * servidor pueda borrarla de Cloudinary. Devuelve la Memoria actualizada.
 */
export function removePhotoFromMemory(
  storyId: string,
  memoryId: string,
  photoId: string,
  storage: KeyValueStorage = getDefaultStorage(),
  { deletedBy = LOCAL_DELETED_BY }: { deletedBy?: string } = {},
): Memory | null {
  const memories = loadRaw(storyId, storage);
  const now = new Date().toISOString();
  const updated = memories.map((memory) => {
    if (memory.id !== memoryId || isDeletedMemory(memory)) return memory;
    const isRemote = /^https:\/\//.test(photoId);
    const tombstones = memory.photoTombstones ?? [];
    return {
      ...memory,
      photos: (memory.photos ?? []).filter((id) => id !== photoId),
      photoTombstones:
        isRemote && !tombstones.some((entry) => entry.photo === photoId)
          ? [...tombstones, { photo: photoId, deletedAt: now, deletedBy }]
          : tombstones,
      updatedAt: now,
      dirty: true,
    };
  });
  saveRaw(storyId, updated, storage);
  return updated.find((memory) => memory.id === memoryId && !isDeletedMemory(memory)) ?? null;
}

/**
 * Edita una Memoria ya guardada reusando el MISMO storage (no crea persistencia
 * nueva): permite cambiar la nota y/o la lista de fotos (agregar o quitar). La
 * primera del array sigue siendo la principal. Toca `updatedAt` porque es una
 * edición real del usuario. Devuelve la Memoria actualizada, o null si no existe.
 */
export function updateMemory(
  storyId: string,
  memoryId: string,
  patch: { note?: string; photos?: string[] },
  storage: KeyValueStorage = getDefaultStorage(),
): Memory | null {
  const memories = loadRaw(storyId, storage);
  const updated = memories.map((memory) =>
    memory.id === memoryId && !isDeletedMemory(memory)
      ? {
          ...memory,
          ...(patch.note !== undefined ? { note: patch.note } : {}),
          ...(patch.photos !== undefined ? { photos: patch.photos } : {}),
          updatedAt: new Date().toISOString(),
          dirty: true,
        }
      : memory,
  );
  saveRaw(storyId, updated, storage);
  return updated.find((memory) => memory.id === memoryId && !isDeletedMemory(memory)) ?? null;
}

/**
 * Reemplaza el id local de una foto (IndexedDB) por su URL remota definitiva una
 * vez subida a Cloudinary. No toca `updatedAt` (no es una edición de la
 * persona), pero sí marca `dirty`: el servidor tiene que recibir la URL nueva.
 */
export function promotePhotoUrl(
  storyId: string,
  memoryId: string,
  localId: string,
  remoteUrl: string,
  storage: KeyValueStorage = getDefaultStorage(),
): void {
  const memories = loadRaw(storyId, storage);
  const updated = memories.map((memory) =>
    memory.id === memoryId && !isDeletedMemory(memory) && (memory.photos ?? []).includes(localId)
      ? {
          ...memory,
          photos: (memory.photos ?? []).map((id) =>
            id === localId ? remoteUrl : id,
          ),
          dirty: true,
        }
      : memory,
  );
  saveRaw(storyId, updated, storage);
}

/**
 * Sobreescribe todas las Memorias de una historia con el resultado ya fusionado
 * que devuelve el servidor de sync — el cliente nunca decide el resultado.
 */
export function replaceAllMemories(
  storyId: string,
  memories: Memory[],
  storage: KeyValueStorage = getDefaultStorage(),
): void {
  saveRaw(storyId, memories, storage);
}
