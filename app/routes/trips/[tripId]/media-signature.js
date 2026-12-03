// POST /api/trips/:tripId/media-signature
// Emite una firma corta para que el teléfono suba UNA foto directo a
// Cloudinary (sin pasar el archivo por Vercel y su límite de 4,5 MB). La firma
// fija la carpeta del viaje y un public_id elegido por el servidor, solo
// imágenes jpg/jpeg/png/webp/heic y overwrite=false. Cloudinary rechaza firmas
// de más de 1 h. Después, el cliente registra el asset en /media-upload, que
// verifica la firma de la respuesta de Cloudinary y el tamaño real.

import { randomBytes } from 'node:crypto';
import { applyCors } from '../../../lib/cors.js';
import { requireTripRole } from '../../../lib/platformAuth.js';
import { sendPlatformError } from '../../../lib/platformErrors.js';
import { getCloudinary, isCloudinaryConfigured } from '../../../lib/alaiaCloudinary.js';
import { buildDirectUploadSignature } from '../../../lib/platformMedia.js';

function tripIdFrom(req) {
  return req.query?.tripId ?? req.query?.id;
}

export function createMediaSignatureHandler(dependencies = {}) {
  const cors = dependencies.applyCors ?? applyCors;
  const authorize = dependencies.requireTripRole ?? requireTripRole;
  const configured = dependencies.isCloudinaryConfigured ?? isCloudinaryConfigured;
  const cloudinaryClient = dependencies.getCloudinary ?? getCloudinary;
  const sendError = dependencies.sendPlatformError ?? sendPlatformError;
  const randomHex = dependencies.randomHex ?? (() => randomBytes(16).toString('hex'));
  const nowSeconds = dependencies.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  const env = dependencies.env ?? process.env;

  return async function handler(req, res) {
    if (cors(req, res)) return;

    if (req.method !== 'POST') {
      res.setHeader('Allow', ['POST']);
      return res.status(405).json({ error: 'Método no permitido' });
    }

    const tripId = tripIdFrom(req);

    try {
      // Solo quien puede escribir recuerdos del viaje puede subir fotos.
      const context = await authorize(req, res, tripId, ['owner', 'editor']);
      if (!context) return;

      if (!configured()) {
        return res.status(503).json({ error: 'Alaia no tiene Cloudinary configurado.' });
      }

      const cloudinary = cloudinaryClient();
      const signature = buildDirectUploadSignature({
        // El id ya validado por la autorización (ObjectId), nunca el string crudo.
        tripId: String(context.trip?._id ?? tripId),
        cloudName: env.CLOUDINARY_CLOUD_NAME,
        apiKey: env.CLOUDINARY_API_KEY,
        apiSecret: env.CLOUDINARY_API_SECRET,
        sign: (params, secret) => cloudinary.utils.api_sign_request(params, secret),
        randomHex: randomHex(),
        nowSeconds: nowSeconds(),
        uploadPreset: env.CLOUDINARY_TRIP_UPLOAD_PRESET || null,
      });

      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json(signature);
    } catch (error) {
      console.error('api/trips/[tripId]/media-signature error:', error);
      return sendError(res, error);
    }
  };
}

export default createMediaSignatureHandler();
