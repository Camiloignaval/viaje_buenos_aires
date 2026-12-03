// Modelo unificado de Memoria (sin campo `type`), espejo de memory/memoryStore.js.

export interface Memory {
  id: string;
  storyId: string;
  chapterId: string;
  activityId: string | null;
  note: string;
  /** Ids de foto (IndexedDB) o URLs remotas ya sincronizadas; la primera es la principal. */
  photos: string[];
  videos: string[];
  favorite: boolean;
  /**
   * Legacy: la acción "Guardar aparte" ya no existe (hoy se borra de verdad),
   * pero los recuerdos archivados antes siguen ocultos — nunca se borran solos.
   */
  archived: boolean;
  /** Reloj del dispositivo: solo para mostrar, nunca decide conflictos. */
  createdAt: string;
  updatedAt: string;
  /**
   * Sello del servidor de la última versión conocida (revisión base). Lo pone
   * el servidor al aceptar una versión; ordena los conflictos. Ausente/null en
   * recuerdos nunca sincronizados o legacy.
   */
  serverUpdatedAt?: string | null;
  /** Cambió en este teléfono desde `serverUpdatedAt` y falta que el servidor lo acepte. */
  dirty?: boolean;
  /** Lápida: el recuerdo se borró para todos. No conserva nota ni fotos. */
  deletedAt?: string | null;
  deletedBy?: string | null;
  /** Fotos remotas quitadas de este recuerdo (no vuelven por una copia vieja). */
  photoTombstones?: PhotoTombstone[];
}

export interface PhotoTombstone {
  photo: string;
  deletedAt: string;
  deletedBy: string | null;
}

/** Subconjunto de la Storage API que memoryStore realmente usa (inyectable en tests). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
