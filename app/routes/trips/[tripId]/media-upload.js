// POST /api/trips/:tripId/media-upload — dos formas:
//  1. Registro de una subida directa (preferida): `{ type: 'image', publicId,
//     version, signature, secureUrl?, memoryLegacyId? }`. El archivo ya está en
//     Cloudinary (subido con la firma de /media-signature). Se verifica que el
//     public_id sea uno de los que el servidor firma para ESTE viaje, que la
//     respuesta venga firmada por Cloudinary con nuestro secreto y, vía Admin
//     API, el tamaño/formato reales.
//  2. Fallback legacy: `{ type, dataUrl }` en base64 (clientes viejos y fotos
//     chicas cuando la firma no está disponible). Sujeto al límite de 4,5 MB.

import { applyCors } from '../../../lib/cors.js';
import { requireTripRole } from '../../../lib/platformAuth.js';
import { getMediaAssetsCollection, toObjectId } from '../../../lib/platformMongo.js';
import { sendPlatformError } from '../../../lib/platformErrors.js';
import { getCloudinary, isCloudinaryConfigured } from '../../../lib/alaiaCloudinary.js';
import {
  cloudinaryUploadOptions,
  createMediaAssetDocument,
  directUploadViolation,
  expectedSecureUrlPrefix,
  isTripDirectUploadPublicId,
  normalizeMediaRegistrationInput,
  normalizeMediaUploadInput,
  publicMediaAsset,
} from '../../../lib/platformMedia.js';

function readBody(req) {
  return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
}

function tripIdFrom(req) {
  return req.query?.tripId ?? req.query?.id;
}

function isNotFound(error) {
  return error?.error?.http_code === 404 || error?.http_code === 404;
}

/**
 * Lee el asset real con el Admin API. Si Cloudinary dice 404, el asset no
 * existe (null). Ante otro fallo (p. ej. límite de Admin API) se confía en lo
 * que ya prueba la firma de la respuesta: public_id + version + secure_url.
 */
async function resolveDirectUpload({ cloudinary, input, body, cloudName, logger }) {
  try {
    return await cloudinary.api.resource(input.publicId, { resource_type: 'image' });
  } catch (error) {
    if (isNotFound(error)) return null;
    logger.warn('[media-upload] Admin API no disponible; se usa la respuesta firmada:', error?.message ?? error);
    const secureUrl = String(body.secureUrl ?? '');
    if (!secureUrl.startsWith(expectedSecureUrlPrefix({ cloudName, version: input.version, publicId: input.publicId }))) {
      return null;
    }
    return {
      public_id: input.publicId,
      secure_url: secureUrl,
      resource_type: 'image',
      format: secureUrl.slice(secureUrl.lastIndexOf('.') + 1).toLowerCase() || null,
      bytes: Number.isFinite(body.bytes) ? body.bytes : null,
      width: Number.isFinite(body.width) ? body.width : null,
      height: Number.isFinite(body.height) ? body.height : null,
    };
  }
}

export function createMediaUploadHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireTripRole ?? requireTripRole;
  const configured = dependencies.isCloudinaryConfigured ?? isCloudinaryConfigured;
  const cloudinaryClient = dependencies.getCloudinary ?? getCloudinary;
  const mediaAssetsCollection = dependencies.getMediaAssetsCollection ?? getMediaAssetsCollection;
  const objectId = dependencies.toObjectId ?? toObjectId;
  const sendError = dependencies.sendPlatformError ?? sendPlatformError;
  const env = dependencies.env ?? process.env;
  const logger = dependencies.logger ?? console;

  async function registerDirectUpload({ res, body, tripId, tripObjectId, userObjectId, cloudinary }) {
    let input;
    try {
      input = normalizeMediaRegistrationInput(body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    if (!isTripDirectUploadPublicId(tripId, input.publicId)) {
      return res.status(403).json({ error: 'Ese archivo no pertenece a este viaje.' });
    }
    if (!cloudinary.utils.verify_api_response_signature(input.publicId, input.version, input.signature)) {
      return res.status(403).json({ error: 'La subida no está firmada por Cloudinary.' });
    }

    const mediaAssets = await mediaAssetsCollection();
    // Idempotente: un reintento tras perder la respuesta no duplica el asset.
    const existing = await mediaAssets.findOne({ tripId: tripObjectId, publicId: input.publicId });
    if (existing) {
      return res.status(200).json({ mediaAsset: publicMediaAsset(existing) });
    }

    const resource = await resolveDirectUpload({ cloudinary, input, body, cloudName: env.CLOUDINARY_CLOUD_NAME, logger });
    if (!resource) {
      return res.status(422).json({ error: 'La foto no está en Cloudinary.' });
    }
    const violation = directUploadViolation(resource);
    if (violation) {
      await Promise.resolve(cloudinary.uploader.destroy(input.publicId, { resource_type: 'image', invalidate: true }))
        .catch(() => undefined);
      return res.status(422).json({ error: `Foto rechazada: ${violation}.` });
    }

    const doc = createMediaAssetDocument({
      tripId: tripObjectId,
      userId: userObjectId,
      input: { type: input.type, memoryLegacyId: input.memoryLegacyId },
      uploadResult: resource,
    });
    const result = await mediaAssets.insertOne(doc);
    return res.status(201).json({ mediaAsset: publicMediaAsset({ ...doc, _id: result.insertedId }) });
  }

  return async function handler(req, res) {
    if (cors(req, res)) return;

    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const tripId = tripIdFrom(req);

    try {
      const context = await authorize(req, res, tripId, ['owner', 'editor']);
      if (!context) return;

      if (!configured()) {
        return res.status(503).json({ error: 'Alaia no tiene Cloudinary configurado.' });
      }

      const body = readBody(req);
      const tripObjectId = objectId(tripId, 'tripId');
      const userObjectId = objectId(context.user.userId, 'userId');
      const cloudinary = cloudinaryClient();

      if (body.publicId) {
        return await registerDirectUpload({
          res,
          body,
          tripId: String(context.trip?._id ?? tripId),
          tripObjectId,
          userObjectId,
          cloudinary,
        });
      }

      const input = normalizeMediaUploadInput(body);
      const uploadResult = await cloudinary.uploader.upload(
        input.dataUrl,
        cloudinaryUploadOptions({ tripId, type: input.type }),
      );
      const doc = createMediaAssetDocument({
        tripId: tripObjectId,
        userId: userObjectId,
        input,
        uploadResult,
      });

      const mediaAssets = await mediaAssetsCollection();
      const result = await mediaAssets.insertOne(doc);
      return res.status(201).json({ mediaAsset: publicMediaAsset({ ...doc, _id: result.insertedId }) });
    } catch (error) {
      console.error('api/trips/[tripId]/media-upload error:', error);
      return sendError(res, error);
    }
  };
}

export default createMediaUploadHandler();
