// Único archivo de sync/ que toca red, `fetch` y `localStorage` — orquesta subir
// fotos pendientes y sincronizar progreso/Memorias. Nunca rompe la experiencia
// local (sigue 100% local-first), pero YA NO traga los errores: cada foto
// devuelve un resultado estructurado (uploaded/failed/deferred/skipped) y los
// fallos se loguean con contexto útil. La fusión de verdad vive en el servidor
// (src/sync/syncMerge.js: orden de servidor + lápidas); acá solo se reconcilia.
//
// Hotfix (fuga de UUID): una foto se considera COMPARTIDA solo cuando el endpoint
// devuelve una URL HTTPS remota. Antes de sincronizar se sanitiza el payload para
// que ningún id local (UUID de IndexedDB ni blob:) viaje al backend; los ids
// locales pendientes NO se borran del estado local — se reincorporan tras la
// fusión para poder reintentar sin perder el Blob.
//
// Dos transportes comparten la misma receta: `syncNow` (legacy, `?token=` contra
// /api/alaia/*) y `syncTrip` (viaje conectado, cookie de sesión). En el viaje
// conectado la foto sube DIRECTO a Cloudinary con una firma corta
// (/media-signature) y después se registra (/media-upload): sin el límite de
// 4,5 MB de Vercel. El base64 queda como fallback para backends viejos.
//
// Reintentos: cada foto y cada viaje esperan 20 s → 40 s → … → 15 min tras un
// fallo (retryBackoff.ts), así el polling no martilla un Cloudinary caído.

import { loadProgress, saveProgress } from "@/features/story/engine/progressStore";
import {
  loadAllMemoriesForSync,
  replaceAllMemories,
  promotePhotoUrl,
} from "@/features/album/data/memoryStore";
import { deletePhotoBlob, loadPhotoBlob } from "@/features/album/data/photoStore";
import { setPhotoStatus, clearPhotoStatus } from "./uploadStatusStore";
import { isTombstone, mergeChapterStatuses, reconcileWithServer } from "./syncMerge";
import {
  TRIP_RETRY_KEY,
  clearRetry,
  isRetryDue,
  photoRetryKey,
  recordRetryFailure,
} from "./retryBackoff";
import type { ChapterStatuses } from "@/features/story/engine/types";
import type { Memory } from "@/features/album/data/types";

const PHOTO_UPLOAD_ENDPOINT = "/api/alaia/photo-upload";
const SYNC_ENDPOINT = "/api/alaia/sync";

/**
 * Sin firma (backend viejo), la foto viaja en base64 por Vercel: ~4/3 del Blob
 * tiene que entrar en el límite de 4,5 MB del body.
 */
export const DATA_URL_FALLBACK_MAX_BYTES = 3 * 1024 * 1024;

export type PhotoOutcomeStatus = "uploaded" | "failed" | "skipped" | "deferred";

export interface PhotoUploadOutcome {
  memoryId: string;
  photoId: string;
  status: PhotoOutcomeStatus;
  url?: string;
  error?: string;
}

export interface SyncResult {
  chapterStatuses: ChapterStatuses;
  memories: Memory[];
  /** Resultado por foto pendiente intentada en esta corrida. */
  photoOutcomes: PhotoUploadOutcome[];
}

/** Callback opcional para refrescar la UI en cada cambio de estado de una foto. */
export type SyncProgress = () => void;

export interface SyncOptions {
  /**
   * true (default, polling/foco/montaje): si el último sync falló, espera su
   * turno de reintento. false (la persona acaba de guardar/borrar algo): se
   * intenta ya. Las fotos siempre respetan su propia espera.
   */
  respectBackoff?: boolean;
}

function syncTokenKey(storyId: string): string {
  return `alaia:sync-token:${storyId}`;
}

export function getSyncToken(storyId: string): string | null {
  return window.localStorage.getItem(syncTokenKey(storyId));
}

export function saveSyncToken(storyId: string, token: string): void {
  window.localStorage.setItem(syncTokenKey(storyId), token);
}

/** Si la URL trae `?token=...`, lo devuelve — si no, null. */
export function extractTokenFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get("token");
}

/**
 * Fuente ÚNICA de verdad de "esta foto ya está compartida": una URL HTTP(S)
 * remota. Un blob URL o un UUID de IndexedDB NO cuentan.
 */
export function isRemotePhotoUrl(value: unknown): value is string {
  return typeof value === "string" && /^https:\/\//.test(value);
}

/**
 * Devuelve una copia de las Memorias con `photos[]` reducido a SOLO URLs remotas.
 * No muta el estado local: ningún id local (UUID/blob:) pendiente viaja al backend.
 */
export function sanitizeMemoriesForRemoteSync(memories: Memory[]): Memory[] {
  return memories.map((memory) => ({
    ...memory,
    photos: (memory.photos ?? []).filter((id) => isRemotePhotoUrl(id)),
  }));
}

/**
 * Reincorpora al resultado fusionado del servidor los ids locales pendientes que
 * se habían sanitizado del payload — así el estado local nunca pierde una foto que
 * todavía no subió. Nunca a un recuerdo borrado.
 */
export function reattachPendingPhotos(
  mergedMemories: Memory[],
  localMemories: Memory[],
): Memory[] {
  const localById = new Map(localMemories.map((memory) => [memory.id, memory]));
  return mergedMemories.map((merged) => {
    const local = localById.get(merged.id);
    if (!local || isTombstone(merged)) return merged;
    const pending = (local.photos ?? []).filter((id) => !isRemotePhotoUrl(id));
    if (pending.length === 0) return merged;
    const remote = merged.photos ?? [];
    return { ...merged, photos: [...remote, ...pending.filter((id) => !remote.includes(id))] };
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.clone().json()) as { error?: string; code?: string };
    return body.code ? `${body.code}: ${body.error ?? ""}`.trim() : body.error ?? response.statusText;
  } catch {
    return response.statusText;
  }
}

/** Respuesta sintética para fallos que no vienen de nuestro backend. */
function failureResponse(status: number, error: string): Response {
  const response = {
    ok: false,
    status,
    statusText: error,
    json: async () => ({ error }),
    clone: () => response,
  };
  return response as unknown as Response;
}

/**
 * Cómo habla un sync con su backend. Hay dos: el legacy por `?token=` contra
 * /api/alaia/* y el de un viaje conectado (cookie de sesión) contra
 * /api/trips/:tripId/*. El resto del recorrido —subir pendientes, sanitizar,
 * fusionar sin perder nada local— es el mismo.
 */
interface SyncTransport {
  photoEndpoint: string;
  syncEndpoint: string;
  uploadPhoto(blob: Blob, memoryId: string): Promise<Response>;
  /** Extrae la URL remota de la respuesta de subida. */
  remoteUrlFrom(body: unknown): unknown;
  postSync(chapterStatuses: ChapterStatuses, memories: Memory[]): Promise<Response>;
}

function legacyTransport(storyId: string, accessToken: string): SyncTransport {
  return {
    photoEndpoint: PHOTO_UPLOAD_ENDPOINT,
    syncEndpoint: SYNC_ENDPOINT,
    uploadPhoto: async (blob) =>
      fetch(PHOTO_UPLOAD_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId, accessToken, image: await blobToDataUrl(blob) }),
      }),
    remoteUrlFrom: (body) => (body as { url?: unknown } | null)?.url,
    postSync: (chapterStatuses, memories) =>
      fetch(SYNC_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId, accessToken, chapterStatuses, memories }),
      }),
  };
}

export function tripPhotoUploadEndpoint(tripId: string): string {
  return `/api/trips/${encodeURIComponent(tripId)}/media-upload`;
}

export function tripMediaSignatureEndpoint(tripId: string): string {
  return `/api/trips/${encodeURIComponent(tripId)}/media-signature`;
}

export function tripSyncEndpoint(tripId: string): string {
  return `/api/trips/${encodeURIComponent(tripId)}/sync`;
}

interface DirectUploadSignature {
  uploadUrl: string;
  fields: Record<string, string>;
  maxBytes?: number;
}

interface CloudinaryUploadResponse {
  public_id?: string;
  version?: number | string;
  signature?: string;
  secure_url?: string;
  format?: string;
  bytes?: number;
  width?: number;
  height?: number;
}

function isDirectUploadSignature(value: unknown): value is DirectUploadSignature {
  const candidate = value as DirectUploadSignature | null;
  return Boolean(
    candidate
      && typeof candidate.uploadUrl === "string"
      && candidate.uploadUrl.startsWith("https://api.cloudinary.com/")
      && candidate.fields
      && typeof candidate.fields === "object",
  );
}

function fileNameFor(blob: Blob): string {
  const subtype = blob.type.startsWith("image/") ? blob.type.slice("image/".length) : "jpeg";
  return `photo.${subtype === "jpeg" ? "jpg" : subtype}`;
}

/**
 * Subida de un viaje conectado: firma → Cloudinary directo → registro. Si el
 * backend todavía no tiene /media-signature (404/405), cae al base64 viejo
 * siempre que la foto entre en el body de Vercel.
 */
async function uploadTripPhoto(tripId: string, blob: Blob, memoryId: string): Promise<Response> {
  const photoEndpoint = tripPhotoUploadEndpoint(tripId);
  const registerBase64 = async () =>
    fetch(photoEndpoint, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "image", dataUrl: await blobToDataUrl(blob), memoryLegacyId: memoryId }),
    });

  const signatureResponse = await fetch(tripMediaSignatureEndpoint(tripId), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "image", bytes: blob.size }),
  });
  if (signatureResponse.status === 404 || signatureResponse.status === 405) {
    if (blob.size > DATA_URL_FALLBACK_MAX_BYTES) {
      return failureResponse(413, "la foto es demasiado grande para subir sin firma directa");
    }
    return registerBase64();
  }
  if (!signatureResponse.ok) return signatureResponse;

  const signature: unknown = await signatureResponse.json().catch(() => null);
  if (!isDirectUploadSignature(signature)) {
    return failureResponse(502, "firma de subida inválida");
  }
  if (typeof signature.maxBytes === "number" && blob.size > signature.maxBytes) {
    return failureResponse(413, "la foto supera el tamaño máximo");
  }

  const form = new FormData();
  for (const [key, value] of Object.entries(signature.fields)) form.append(key, String(value));
  form.append("file", blob, fileNameFor(blob));
  // A Cloudinary directo: sin cookies ni credenciales nuestras.
  const cloudinaryResponse = await fetch(signature.uploadUrl, { method: "POST", body: form });
  if (!cloudinaryResponse.ok) {
    const message = await readErrorMessage(cloudinaryResponse);
    return failureResponse(cloudinaryResponse.status, `cloudinary: ${message}`);
  }
  const uploaded = (await cloudinaryResponse.json().catch(() => null)) as CloudinaryUploadResponse | null;
  if (!uploaded?.public_id || uploaded.version == null || !uploaded.signature) {
    return failureResponse(502, "cloudinary respondió sin public_id/version/signature");
  }

  return fetch(photoEndpoint, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "image",
      publicId: uploaded.public_id,
      version: String(uploaded.version),
      signature: uploaded.signature,
      secureUrl: uploaded.secure_url,
      format: uploaded.format,
      bytes: uploaded.bytes,
      width: uploaded.width,
      height: uploaded.height,
      memoryLegacyId: memoryId,
    }),
  });
}

function tripTransport(tripId: string): SyncTransport {
  const photoEndpoint = tripPhotoUploadEndpoint(tripId);
  const syncEndpoint = tripSyncEndpoint(tripId);
  return {
    photoEndpoint,
    syncEndpoint,
    // La sesión vive en una cookie HttpOnly: `credentials: "include"` siempre.
    uploadPhoto: (blob, memoryId) => uploadTripPhoto(tripId, blob, memoryId),
    remoteUrlFrom: (body) => (body as { mediaAsset?: { url?: unknown } } | null)?.mediaAsset?.url,
    postSync: (chapterStatuses, memories) =>
      fetch(syncEndpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chapterStatuses, memories }),
      }),
  };
}

/**
 * Sube las fotos todavía locales de cada Memoria y las promueve a su URL
 * remota. Devuelve un resultado por foto — nunca traga el error: un fallo deja
 * la foto local intacta, la marca `failed`, agenda su reintento (espera
 * exponencial) y se loguea con contexto. Una foto en espera queda `deferred`.
 */
async function uploadPendingPhotos(
  storyId: string,
  transport: SyncTransport,
  memories: Memory[],
  onProgress?: SyncProgress,
): Promise<PhotoUploadOutcome[]> {
  const endpoint = transport.photoEndpoint;
  const outcomes: PhotoUploadOutcome[] = [];

  const fail = (memoryId: string, photoId: string, error: string, context: Record<string, unknown>) => {
    console.error("[alaia sync] no se pudo subir la foto", { endpoint, storyId, photoId, memoryId, error, ...context });
    setPhotoStatus(storyId, photoId, "failed");
    const retry = recordRetryFailure(storyId, photoRetryKey(photoId));
    outcomes.push({ memoryId, photoId, status: "failed", error });
    onProgress?.();
    return retry;
  };

  for (const memory of memories) {
    if (isTombstone(memory)) continue;
    for (const photoId of memory.photos ?? []) {
      if (isRemotePhotoUrl(photoId)) {
        continue; // ya compartida
      }
      if (!isRetryDue(storyId, photoRetryKey(photoId))) {
        outcomes.push({ memoryId: memory.id, photoId, status: "deferred" });
        continue;
      }
      const blob = await loadPhotoBlob(photoId);
      if (!blob) {
        // El id no resuelve a un Blob local (p. ej. ya limpiado): no hay nada que subir.
        outcomes.push({ memoryId: memory.id, photoId, status: "skipped" });
        continue;
      }

      setPhotoStatus(storyId, photoId, "uploading");
      onProgress?.();

      let response: Response;
      try {
        response = await transport.uploadPhoto(blob, memory.id);
      } catch (networkError) {
        const message = networkError instanceof Error ? networkError.message : String(networkError);
        fail(memory.id, photoId, message, { kind: "network" });
        continue;
      }

      if (!response.ok) {
        const message = await readErrorMessage(response);
        fail(memory.id, photoId, `${response.status} ${message}`, { status: response.status });
        continue;
      }

      const remoteUrl = transport.remoteUrlFrom(await response.json().catch(() => null));
      // Solo se considera compartida si la respuesta trae una URL HTTPS remota válida.
      if (!isRemotePhotoUrl(remoteUrl)) {
        fail(memory.id, photoId, "respuesta sin url remota", { status: response.status });
        continue;
      }

      promotePhotoUrl(storyId, memory.id, photoId, remoteUrl);
      clearPhotoStatus(storyId, photoId);
      clearRetry(storyId, photoRetryKey(photoId));
      outcomes.push({ memoryId: memory.id, photoId, status: "uploaded", url: remoteUrl });
      onProgress?.();
    }
  }
  return outcomes;
}

/**
 * Sincroniza el progreso y las Memorias de `storyId` contra el backend legacy,
 * si hay un `accessToken` guardado. Devuelve el resultado, o `null` si no hay
 * token o el sync está en espera de reintento — sin cambiar nada.
 */
export async function syncNow(
  storyId: string,
  onProgress?: SyncProgress,
  options?: SyncOptions,
): Promise<SyncResult | null> {
  const accessToken = getSyncToken(storyId);
  if (!accessToken) {
    return null;
  }
  return runSync(storyId, legacyTransport(storyId, accessToken), onProgress, options);
}

/**
 * Sync de un viaje conectado: misma receta que `syncNow`, pero autenticado con la
 * cookie de sesión contra /api/trips/:tripId/* (owner/editor). Un fallo (sin
 * red, 401/403, Cloudinary caído) nunca borra nada local: queda pendiente y se
 * reintenta con espera exponencial.
 */
export async function syncTrip(
  tripId: string,
  onProgress?: SyncProgress,
  options?: SyncOptions,
): Promise<SyncResult | null> {
  if (!tripId) return null;
  return runSync(tripId, tripTransport(tripId), onProgress, options);
}

/** Borra los Blob locales de recuerdos que otro miembro borró (Art. 11). */
function releaseDeletedLocalPhotos(storyId: string, before: Memory[], after: Memory[]): void {
  const deletedIds = new Set(after.filter((memory) => isTombstone(memory)).map((memory) => memory.id));
  const stillUsed = new Set(after.flatMap((memory) => memory.photos ?? []));
  for (const memory of before) {
    if (!deletedIds.has(memory.id) || isTombstone(memory)) continue;
    for (const photoId of memory.photos ?? []) {
      if (isRemotePhotoUrl(photoId) || stillUsed.has(photoId)) continue;
      clearPhotoStatus(storyId, photoId);
      clearRetry(storyId, photoRetryKey(photoId));
      void deletePhotoBlob(photoId).catch(() => undefined);
    }
  }
}

async function runSync(
  storyId: string,
  transport: SyncTransport,
  onProgress?: SyncProgress,
  { respectBackoff = true }: SyncOptions = {},
): Promise<SyncResult | null> {
  const endpoint = transport.syncEndpoint;
  if (respectBackoff && !isRetryDue(storyId, TRIP_RETRY_KEY)) {
    return null; // en espera: el backend falló hace poco
  }

  // 1) Subir pendientes (promueve en local las que suben; deja las que fallan).
  const photoOutcomes = await uploadPendingPhotos(
    storyId,
    transport,
    loadAllMemoriesForSync(storyId),
    onProgress,
  );

  // 2) Estado local ya con las subidas promovidas a URL (lápidas incluidas).
  const chapterStatuses = loadProgress(storyId);
  const localMemories = loadAllMemoriesForSync(storyId);

  // 3) Payload SIN ids locales: ningún UUID/blob viaja al backend.
  const sanitizedMemories = sanitizeMemoriesForRemoteSync(localMemories);

  const failSync = (details: Record<string, unknown>): SyncResult => {
    console.error("[alaia sync] no se pudo sincronizar", { endpoint, storyId, ...details });
    recordRetryFailure(storyId, TRIP_RETRY_KEY);
    return { chapterStatuses, memories: localMemories, photoOutcomes };
  };

  let response: Response;
  try {
    response = await transport.postSync(chapterStatuses, sanitizedMemories);
  } catch (networkError) {
    const message = networkError instanceof Error ? networkError.message : String(networkError);
    return failSync({ kind: "network", message });
  }

  if (!response.ok) {
    return failSync({ status: response.status, message: await readErrorMessage(response) });
  }

  let merged: { chapterStatuses?: ChapterStatuses; memories?: Memory[] };
  try {
    merged = (await response.json()) as typeof merged;
  } catch {
    return failSync({ message: "respuesta no es JSON" });
  }
  if (!Array.isArray(merged?.memories)) {
    return failSync({ message: "respuesta sin memories" });
  }
  clearRetry(storyId, TRIP_RETRY_KEY);

  // 4) Mientras la red respondía, la persona pudo guardar/editar/borrar algo:
  //    se reconcilia contra lo local de AHORA (sin relojes: lo que cambió desde
  //    el envío se conserva; lo demás es la versión del servidor; una lápida
  //    del servidor gana siempre) y se reincorporan los pendientes locales.
  const currentLocal = loadAllMemoriesForSync(storyId);
  const finalMemories = reattachPendingPhotos(
    reconcileWithServer(merged.memories, localMemories, currentLocal),
    currentLocal,
  );
  const finalStatuses = mergeChapterStatuses(merged.chapterStatuses ?? {}, loadProgress(storyId));
  saveProgress(storyId, finalStatuses);
  replaceAllMemories(storyId, finalMemories);
  releaseDeletedLocalPhotos(storyId, currentLocal, finalMemories);
  return { chapterStatuses: finalStatuses, memories: finalMemories, photoOutcomes };
}
