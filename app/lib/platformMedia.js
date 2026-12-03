export const USER_MEDIA_FOLDER_PREFIX = 'alaia/trips';
export const STORY_MEDIA_FOLDER_PREFIX = 'alaia/stories';

export const STORY_MEDIA_SOURCES = Object.freeze({
  adminUpload: 'admin_upload',
  licensed: 'licensed',
  aiGenerated: 'ai_generated',
  placeholder: 'placeholder',
});

export const STORY_MEDIA_STATUSES = Object.freeze({
  ready: 'ready',
  needsReview: 'needs_review',
});

export const STORY_MEDIA_LINK_TARGETS = Object.freeze({
  cover: 'cover',
  chapter: 'chapter',
  activity: 'activity',
  texture: 'texture',
  postcard: 'postcard',
});

const STORY_MEDIA_SOURCE_VALUES = new Set(Object.values(STORY_MEDIA_SOURCES));
const STORY_MEDIA_STATUS_VALUES = new Set(Object.values(STORY_MEDIA_STATUSES));
const STORY_MEDIA_LINK_TARGET_VALUES = new Set(Object.values(STORY_MEDIA_LINK_TARGETS));

export function userMediaFolder(tripId) {
  if (!tripId) {
    throw new Error('userMediaFolder requiere tripId.');
  }
  return `${USER_MEDIA_FOLDER_PREFIX}/${tripId}`;
}

export function storyMediaFolder(storyId) {
  if (!storyId) {
    throw new Error('storyMediaFolder requiere storyId.');
  }
  return `${STORY_MEDIA_FOLDER_PREFIX}/${storyId}`;
}

export function normalizeStoryMedia(input) {
  const media = {
    url: input?.url,
    alt: input?.alt,
    source: input?.source,
    status: input?.status,
    credit: input?.credit ?? null,
    linkedTo: input?.linkedTo,
  };

  if (!media.url || typeof media.url !== 'string') {
    throw new Error('Story Media requiere url.');
  }
  if (!media.alt || typeof media.alt !== 'string') {
    throw new Error('Story Media requiere alt.');
  }
  if (!STORY_MEDIA_SOURCE_VALUES.has(media.source)) {
    throw new Error('Story Media source inválido.');
  }
  if (!STORY_MEDIA_STATUS_VALUES.has(media.status)) {
    throw new Error('Story Media status inválido.');
  }
  if (!STORY_MEDIA_LINK_TARGET_VALUES.has(media.linkedTo)) {
    throw new Error('Story Media linkedTo inválido.');
  }
  if (media.credit !== null && typeof media.credit !== 'string') {
    throw new Error('Story Media credit debe ser string o null.');
  }

  return media;
}

export function assertStoryMediaPublishable(storyMediaList) {
  const blocked = storyMediaList.filter((media) => normalizeStoryMedia(media).status !== STORY_MEDIA_STATUSES.ready);
  if (blocked.length > 0) {
    throw new Error('Una historia publicada solo puede usar Story Media con status ready.');
  }
  return true;
}

export function resolveAiGeneratedPlaceStatus({ representsRealPlace } = {}) {
  return representsRealPlace ? STORY_MEDIA_STATUSES.needsReview : STORY_MEDIA_STATUSES.ready;
}


export const USER_MEDIA_TYPES = Object.freeze({
  image: 'image',
  video: 'video',
});

const USER_MEDIA_TYPE_VALUES = new Set(Object.values(USER_MEDIA_TYPES));

export function normalizeMediaUploadInput(input = {}) {
  const type = String(input.type ?? '').trim();
  const dataUrl = String(input.dataUrl ?? input.image ?? input.video ?? '').trim();
  const memoryLegacyId = input.memoryLegacyId == null ? null : String(input.memoryLegacyId).trim() || null;

  if (!USER_MEDIA_TYPE_VALUES.has(type)) {
    throw new Error('MediaAsset type debe ser image o video.');
  }
  if (!dataUrl.startsWith(`data:${type}/`)) {
    throw new Error(type === USER_MEDIA_TYPES.image ? 'Imagen inválida o faltante.' : 'Video inválido o faltante.');
  }

  return { type, dataUrl, memoryLegacyId };
}

export function cloudinaryUploadOptions({ tripId, type }) {
  return {
    folder: userMediaFolder(tripId),
    resource_type: type,
  };
}

export function createMediaAssetDocument({ tripId, userId, input, uploadResult, now = new Date().toISOString() }) {
  return {
    tripId,
    uploadedByUserId: userId,
    memoryLegacyId: input.memoryLegacyId,
    type: input.type,
    url: uploadResult.secure_url,
    publicId: uploadResult.public_id,
    provider: 'cloudinary',
    resourceType: uploadResult.resource_type ?? input.type,
    format: uploadResult.format ?? null,
    bytes: uploadResult.bytes ?? null,
    width: uploadResult.width ?? null,
    height: uploadResult.height ?? null,
    duration: uploadResult.duration ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

export function publicMediaAsset(asset) {
  return {
    id: String(asset._id),
    tripId: String(asset.tripId),
    uploadedByUserId: String(asset.uploadedByUserId),
    memoryLegacyId: asset.memoryLegacyId ?? null,
    type: asset.type,
    url: asset.url,
    publicId: asset.publicId,
    provider: asset.provider,
    resourceType: asset.resourceType,
    format: asset.format,
    bytes: asset.bytes,
    width: asset.width,
    height: asset.height,
    duration: asset.duration,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Subida directa firmada a Cloudinary (Auditoría 2026-12). El teléfono sube el
// Blob directo a Cloudinary con una firma corta emitida por el backend y luego
// registra el asset. Así ninguna foto pasa por el límite de 4,5 MB de Vercel.
// Todo parámetro del que depende la seguridad va FIRMADO: public_id (elegido
// por el servidor dentro de la carpeta del viaje), formatos permitidos,
// overwrite=false y, si existe, el upload preset firmado.

export const DIRECT_UPLOAD_ALLOWED_FORMATS = Object.freeze(['jpg', 'jpeg', 'png', 'webp', 'heic']);
export const DIRECT_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
/** Cloudinary rechaza firmas con `timestamp` de más de 1 h: ese es el techo real. */
export const DIRECT_UPLOAD_SIGNATURE_TTL_SECONDS = 60 * 60;

const DIRECT_UPLOAD_ID_PATTERN = /^m_[a-f0-9]{32}$/;

export function directUploadPublicId(tripId, randomHex) {
  if (!/^[a-f0-9]{32}$/.test(String(randomHex ?? ''))) {
    throw new Error('directUploadPublicId requiere 32 hex aleatorios.');
  }
  return `${userMediaFolder(tripId)}/m_${randomHex}`;
}

/** ¿Este public_id es uno de los que el servidor firma para ESTE viaje? */
export function isTripDirectUploadPublicId(tripId, publicId) {
  if (!tripId || typeof publicId !== 'string') return false;
  const prefix = `${userMediaFolder(tripId)}/`;
  return publicId.startsWith(prefix) && DIRECT_UPLOAD_ID_PATTERN.test(publicId.slice(prefix.length));
}

/**
 * Arma la firma para una subida directa. `sign(params, secret)` es
 * `cloudinary.utils.api_sign_request` (inyectable en tests).
 */
export function buildDirectUploadSignature({
  tripId,
  cloudName,
  apiKey,
  apiSecret,
  sign,
  randomHex,
  nowSeconds = Math.floor(Date.now() / 1000),
  uploadPreset = null,
}) {
  if (!cloudName || !apiKey || !apiSecret || typeof sign !== 'function') {
    throw new Error('buildDirectUploadSignature requiere credenciales de Cloudinary.');
  }
  const publicId = directUploadPublicId(tripId, randomHex);
  const params = {
    allowed_formats: DIRECT_UPLOAD_ALLOWED_FORMATS.join(','),
    overwrite: 'false',
    public_id: publicId,
    timestamp: String(nowSeconds),
  };
  if (uploadPreset) params.upload_preset = uploadPreset;
  const signature = sign(params, apiSecret);
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
    fields: { ...params, api_key: apiKey, signature },
    publicId,
    maxBytes: DIRECT_UPLOAD_MAX_BYTES,
    allowedFormats: [...DIRECT_UPLOAD_ALLOWED_FORMATS],
    expiresAt: new Date((nowSeconds + DIRECT_UPLOAD_SIGNATURE_TTL_SECONDS) * 1000).toISOString(),
  };
}

/** Body de registro de un asset ya subido directo: `{ type, publicId, version, signature, … }`. */
export function normalizeMediaRegistrationInput(input = {}) {
  const type = String(input.type ?? 'image').trim();
  if (type !== USER_MEDIA_TYPES.image) {
    throw new Error('La subida directa solo acepta imágenes.');
  }
  const publicId = String(input.publicId ?? '').trim();
  const version = String(input.version ?? '').trim();
  const signature = String(input.signature ?? '').trim();
  if (!publicId) throw new Error('Falta publicId.');
  if (!/^\d+$/.test(version)) throw new Error('version inválida.');
  if (!/^[a-f0-9]{40,64}$/i.test(signature)) throw new Error('signature inválida.');
  const memoryLegacyId = input.memoryLegacyId == null ? null : String(input.memoryLegacyId).trim() || null;
  return { type, publicId, version, signature, memoryLegacyId };
}

/** Prefijo esperado de la secure_url de un asset (sin la extensión). */
export function expectedSecureUrlPrefix({ cloudName, version, publicId }) {
  return `https://res.cloudinary.com/${cloudName}/image/upload/v${version}/${publicId}.`;
}

/**
 * Valida el resultado del Admin API (`cloudinary.api.resource`) contra las
 * reglas de la firma. Devuelve el motivo del rechazo, o null si está bien.
 */
export function directUploadViolation(resource, { maxBytes = DIRECT_UPLOAD_MAX_BYTES } = {}) {
  if (!resource || typeof resource !== 'object') return 'asset inexistente';
  if ((resource.resource_type ?? 'image') !== 'image') return 'el asset no es una imagen';
  const format = String(resource.format ?? '').toLowerCase();
  if (format && !DIRECT_UPLOAD_ALLOWED_FORMATS.includes(format)) return `formato no permitido: ${format}`;
  if (Number.isFinite(resource.bytes) && resource.bytes > maxBytes) return 'la foto supera el tamaño máximo';
  return null;
}

// ---------------------------------------------------------------------------
// Borrado honesto (Art. 11): cuando ningún recuerdo del viaje referencia una
// foto, su asset se borra de Cloudinary. Best-effort: si Cloudinary falla, el
// MediaAsset queda marcado `deletionPendingAt` y se reintenta en el próximo sync.

const DELETION_RETRY_BATCH = 10;

export async function destroyUnreferencedTripMedia({
  mediaAssets,
  cloudinary,
  tripId,
  urls = [],
  now = new Date().toISOString(),
  logger = console,
}) {
  const pendingFilter = { tripId, deletionPendingAt: { $exists: true } };
  const filter = urls.length > 0
    ? { $or: [{ tripId, url: { $in: urls } }, pendingFilter] }
    : pendingFilter;
  const assets = await mediaAssets.find(filter).limit(urls.length + DELETION_RETRY_BATCH).toArray();
  const outcome = { deleted: 0, pending: 0 };

  for (const asset of assets) {
    let gone = false;
    if (cloudinary && asset.publicId) {
      try {
        const result = await cloudinary.uploader.destroy(asset.publicId, {
          resource_type: asset.resourceType ?? 'image',
          invalidate: true,
        });
        gone = result?.result === 'ok' || result?.result === 'not found';
      } catch (error) {
        logger.warn('[platformMedia] no se pudo borrar el asset de Cloudinary:', asset.publicId, error?.message ?? error);
      }
    }
    if (gone) {
      await mediaAssets.deleteOne({ _id: asset._id });
      outcome.deleted += 1;
    } else {
      await mediaAssets.updateOne(
        { _id: asset._id },
        { $set: { deletionPendingAt: asset.deletionPendingAt ?? now, updatedAt: now } },
      );
      outcome.pending += 1;
    }
  }
  return outcome;
}
