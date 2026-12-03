// POST /api/admin/media-upload — sube una imagen curada para una historia
// (portada, héroe de un día o foto de una actividad) desde Alaia Studio.
//
// Body JSON: { tripId, image: "data:image/<jpeg|png|webp>;base64,..." }.
// Va a Cloudinary en `alaia/stories/trip-<tripId>/`, limitada a 2000 px con
// calidad automática al subir, y devuelve una URL https con f_auto,q_auto.
// Studio escribe esa URL en el JSON (assets.heroImage / activities[].image).
//
// Tamaño: se aceptan originales de hasta 10 MB, pero el body de una función
// de Vercel tiene un tope de ~4,5 MB, así que Studio reduce la imagen en el
// navegador antes de enviarla; el servidor igual valida tipo, firma y tamaño.

import { applyCors } from '../../lib/cors.js';
import { getCloudinary, isCloudinaryConfigured } from '../../lib/alaiaCloudinary.js';
import { STORY_MEDIA_FOLDER_PREFIX } from '../../lib/platformMedia.js';
import { toObjectId } from '../../lib/platformMongo.js';
import { sendPlatformError } from '../../lib/platformErrors.js';
import { requireAdmin } from './adminAuth.js';

export const MAX_STORY_IMAGE_BYTES = 10 * 1024 * 1024;
export const STORY_IMAGE_MAX_DIMENSION = 2000;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function storyImageFolder(tripId) {
  return `${STORY_MEDIA_FOLDER_PREFIX}/trip-${tripId}`;
}

function hasImageSignature(type, bytes) {
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === 'image/png') return bytes[0] === 0x89 && bytes.subarray(1, 4).toString('ascii') === 'PNG';
  if (type === 'image/webp') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  return false;
}

/** `{ ok: true, type, bytes }` o `{ ok: false, status, error }`. */
export function validateStoryImage(dataUrl) {
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl ?? ''));
  if (!match) return { ok: false, status: 400, error: 'Falta la imagen o no tiene un formato válido.' };
  const type = match[1].toLowerCase();
  if (!ALLOWED_TYPES.has(type)) return { ok: false, status: 415, error: 'Solo se aceptan imágenes JPG, PNG o WebP.' };
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length === 0) return { ok: false, status: 400, error: 'La imagen está vacía.' };
  if (bytes.length > MAX_STORY_IMAGE_BYTES) return { ok: false, status: 413, error: 'La imagen supera los 10 MB.' };
  if (!hasImageSignature(type, bytes)) return { ok: false, status: 415, error: 'El archivo no es una imagen válida.' };
  return { ok: true, type, bytes: bytes.length };
}

export function storyImageUploadOptions(tripId) {
  return {
    folder: storyImageFolder(tripId),
    resource_type: 'image',
    // Transformación entrante: el original guardado ya queda acotado.
    transformation: [{ width: STORY_IMAGE_MAX_DIMENSION, height: STORY_IMAGE_MAX_DIMENSION, crop: 'limit', quality: 'auto' }],
  };
}

function readBody(req) {
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body || '{}');
    } catch {
      return {};
    }
  }
  return req.body ?? {};
}

export function createAdminMediaUploadHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireAdmin ?? requireAdmin;
  const configured = dependencies.isCloudinaryConfigured ?? isCloudinaryConfigured;
  const cloudinaryClient = dependencies.getCloudinary ?? getCloudinary;

  return async function handler(req, res) {
    if (cors(req, res)) return;
    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }
    const admin = await authorize(req, res);
    if (!admin) return;

    if (!configured()) {
      return res.status(503).json({ error: 'Alaia no tiene Cloudinary configurado (CLOUDINARY_CLOUD_NAME / API_KEY / API_SECRET).' });
    }

    const body = readBody(req);
    try {
      const tripId = String(toObjectId(body.tripId, 'tripId'));
      const check = validateStoryImage(body.image);
      if (!check.ok) return res.status(check.status).json({ error: check.error });

      const cloudinary = cloudinaryClient();
      const uploaded = await cloudinary.uploader.upload(body.image, storyImageUploadOptions(tripId));
      const url = cloudinary.url(uploaded.public_id, {
        secure: true,
        version: uploaded.version,
        fetch_format: 'auto',
        quality: 'auto',
      });
      return res.status(201).json({
        url: url || uploaded.secure_url,
        secureUrl: uploaded.secure_url,
        publicId: uploaded.public_id,
        width: uploaded.width ?? null,
        height: uploaded.height ?? null,
        bytes: uploaded.bytes ?? null,
      });
    } catch (error) {
      if (error?.http_code || error?.error) {
        console.error('[admin/media-upload] Cloudinary rechazó la subida.', { code: error.http_code ?? null });
        return res.status(502).json({ error: 'Cloudinary no pudo guardar la imagen.' });
      }
      return sendPlatformError(res, error);
    }
  };
}

export default createAdminMediaUploadHandler();
