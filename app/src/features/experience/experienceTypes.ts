// Tipos compartidos por el árbol de componentes de la experience.

import type { Memory } from "@/features/album/data/types";
import type { ChapterStatuses, StoryPackage, StoryView } from "@/features/story/engine/types";
import type { Theme } from "./lib/format";
import type { StagedPhoto } from "./lib/photoSlot";
import type { LockedChapterNotice } from "./lib/lockedChapter";
import type { ProductiveAdaptiveJourneyState } from "./hooks/useProductiveAdaptiveJourney";
import type { VisibleExperienceObserver } from "./lib/visibleExperience";

export type CoverIntroState = "idle" | "video" | "revealing" | "done";

/** Estado de subida/sincronización de una foto, resuelto para la UI. */
export type PhotoSyncStatus = "uploaded" | "uploading" | "pending" | "failed";

export interface InstallBannerState {
  platform: "ios" | "android";
}

export interface PendingNotification {
  key: string;
  title: string;
  body: string;
}

/** Acciones del usuario — reemplazan la delegación por `data-action` del vanilla. */
export interface ExperienceActions {
  start(chapterId: string): void;
  askClose(): void;
  cancelClose(): void;
  complete(chapterId: string): void;
  toggleTheme(nextTheme: Theme): void;
  openPreparations(): void;
  closePreparations(): void;
  openIndex(): void;
  resumeReading(): void;
  togglePreparation(item: {
    id: string;
    title: string;
    category: string;
    completed: boolean;
  }): void;
  /** `waitingForPrevious`: la fecha ya llegó; solo falta cerrar el capítulo anterior. */
  openLockedChapter(chapterId: string, unlockLabel: string, waitingForPrevious?: boolean): void;
  closeLockedChapter(): void;
  /**
   * Abre un capítulo no bloqueado para leerlo (releer un día vivido; en modo
   * libro, cualquier capítulo con fecha alcanzada o el epílogo). No toca el progreso.
   */
  openChapter?(chapterId: string): void;
  /** Vuelve a la página que corresponde por la historia (en modo libro, la portada del libro). */
  closeChapter?(): void;
  replayIntro(): void;
  /**
   * Guarda un recuerdo. Resuelve `false` si no quedó guardado en el teléfono:
   * el borrador (texto y fotos) se conserva para reintentar.
   */
  createMemory(chapterId: string, activityId: string | null, note: string): Promise<boolean> | void;
  selectPlace(chapterId: string, activityId: string | null, place: string): void;
  selectEpiloguePhoto(chapterId: string, activityId: string | null, photoId: string): void;
  addStagedPhotos(chapterId: string, activityId: string | null, files: FileList): void;
  removeStagedPhoto(chapterId: string, activityId: string | null, tempId: string): void;
  setPrimaryPhoto(chapterId: string, activityId: string | null, tempId: string): void;
  favoriteMemory(memoryId: string): void;
  /**
   * Borra el recuerdo de verdad, para todos los miembros (lápida sincronizada,
   * fotos borradas del teléfono y de Cloudinary). No se puede deshacer (Art. 11).
   */
  deleteMemory(memoryId: string): void;
  editMemoryNote(memoryId: string, note: string): void;
  addPhotosToMemory(memoryId: string, files: FileList): void;
  removeMemoryPhoto(memoryId: string, photoId: string): void;
  reorderMemoryPhotos(memoryId: string, photoIds: string[]): void;
  /** Reintenta subir las fotos pendientes/fallidas y volver a sincronizar. */
  retryPhotoSync(): void;
  openAlbum(): void;
  closeAlbum(): void;
  installApp(): void;
  dismissInstall(): void;
  allowNotifications(): void;
  dismissNotificationPrompt(): void;
  registerIntroVideo(el: HTMLVideoElement | null): void;
}

/** Todo lo que el árbol de componentes necesita — espejo de las `options` de renderExperience. */
export interface ExperienceContextValue {
  storyPackage: StoryPackage;
  /** Scope de persistencia por viaje (tripId; en demo, el id del package). */
  scopeId: string;
  view: StoryView;
  /** Estados de progreso por id (incluye claves sintéticas como `${chapterId}::arrival`). */
  chapterStatuses: ChapterStatuses;
  /** Capítulo abierto desde el índice cuando no es el que toca por la historia. */
  readingChapterId?: string | null;
  /** Zona IANA efectiva de la narrativa (la del Trip conectado si existe). */
  tripTimezone?: string;
  now: Date;
  interactive: boolean;
  theme: Theme;
  memories: Memory[];
  confirmingClose: boolean;
  justTransformed: boolean;
  photoUrls: Record<string, string>;
  /** Estado de sincronización por id de foto (para el estado visual de cada recuerdo). */
  photoStatuses: Record<string, PhotoSyncStatus>;
  /** Hay un accessToken de sync guardado ⇒ tiene sentido mostrar estado de subida. */
  syncEnabled: boolean;
  stagedPhotosBySlot: Map<string, StagedPhoto[]>;
  availableTripPhotos: string[];
  showingTripAlbum: boolean;
  indexNavigationOpen: boolean;
  tripMemories: Memory[];
  installBanner: InstallBannerState | null;
  pendingNotification: PendingNotification | null;
  coverIntroState: CoverIntroState;
  lockedChapterNotice: LockedChapterNotice | null;
  showingPreparations: boolean;
  preparationCompletedIds: string[];
  contextualCompanion: ProductiveAdaptiveJourneyState | null;
  semanticMemoryScope: Readonly<{
    tripId: string;
    storyId: string;
    observer?: VisibleExperienceObserver;
  }> | null;
  actions: ExperienceActions;
}
