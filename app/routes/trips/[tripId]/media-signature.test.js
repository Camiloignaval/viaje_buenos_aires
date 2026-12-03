import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import { v2 as cloudinarySdk } from 'cloudinary';
import { createMediaSignatureHandler } from './media-signature.js';

const ENV = {
  CLOUDINARY_CLOUD_NAME: 'demo-cloud',
  CLOUDINARY_API_KEY: '123456',
  CLOUDINARY_API_SECRET: 'shh-secret',
};
const HEX = 'a'.repeat(32);

function response() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name] = value; },
  };
}

function handlerWith(overrides = {}) {
  const tripId = new ObjectId();
  const calls = [];
  const handler = createMediaSignatureHandler({
    applyCors: () => false,
    requireTripRole: async (_req, _res, id, roles) => {
      calls.push({ id, roles });
      return { user: { userId: 'u1' }, trip: { _id: tripId }, role: 'editor' };
    },
    isCloudinaryConfigured: () => true,
    getCloudinary: () => ({ utils: cloudinarySdk.utils }),
    randomHex: () => HEX,
    nowSeconds: () => 1_800_000_000,
    env: ENV,
    ...overrides,
  });
  return { handler, tripId, calls };
}

test('media-signature: solo owner/editor del viaje (autoriza con requireTripRole)', async () => {
  const { handler, tripId, calls } = handlerWith();
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [{ id: String(tripId), roles: ['owner', 'editor'] }]);
});

test('media-signature: sin sesión o sin acceso no emite firma', async () => {
  const { handler } = handlerWith({
    requireTripRole: async (_req, res) => { res.status(403).json({ error: 'No tienes acceso a este viaje.' }); return null; },
  });
  const res = response();
  await handler({ method: 'POST', query: { tripId: 'otro' } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.signature, undefined);
  assert.equal(res.body.fields, undefined);
});

test('media-signature: firma carpeta del viaje, public_id del servidor, formatos y overwrite', async () => {
  const { handler, tripId } = handlerWith();
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) }, body: { public_id: 'otra/carpeta/x', folder: 'hack' } }, res);

  const { fields, uploadUrl, publicId, expiresAt, maxBytes } = res.body;
  assert.equal(uploadUrl, 'https://api.cloudinary.com/v1_1/demo-cloud/image/upload');
  assert.equal(publicId, `alaia/trips/${tripId}/m_${HEX}`);
  assert.equal(fields.public_id, publicId, 'el cliente no elige el public_id');
  assert.equal(fields.allowed_formats, 'jpg,jpeg,png,webp,heic');
  assert.equal(fields.overwrite, 'false');
  assert.equal(fields.timestamp, '1800000000');
  assert.equal(fields.api_key, '123456');
  assert.equal(fields.folder, undefined);
  assert.equal(expiresAt, new Date((1_800_000_000 + 3600) * 1000).toISOString());
  assert.equal(maxBytes, 15 * 1024 * 1024);
  assert.equal(res.headers['Cache-Control'], 'no-store');

  // La firma cubre exactamente los parámetros devueltos (salvo api_key/signature).
  const { api_key: _key, signature, ...signed } = fields;
  assert.equal(signature, cloudinarySdk.utils.api_sign_request(signed, ENV.CLOUDINARY_API_SECRET));
  assert.notEqual(signature, cloudinarySdk.utils.api_sign_request({ ...signed, public_id: 'otra/carpeta/x' }, ENV.CLOUDINARY_API_SECRET));
  assert.doesNotMatch(JSON.stringify(res.body), /shh-secret/);
});

test('media-signature: firma el upload preset si está configurado', async () => {
  const { handler, tripId } = handlerWith({ env: { ...ENV, CLOUDINARY_TRIP_UPLOAD_PRESET: 'alaia_trip_photos' } });
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) } }, res);
  const { api_key: _key, signature, ...signed } = res.body.fields;
  assert.equal(signed.upload_preset, 'alaia_trip_photos');
  assert.equal(signature, cloudinarySdk.utils.api_sign_request(signed, ENV.CLOUDINARY_API_SECRET));
});

test('media-signature: 503 sin Cloudinary y 405 fuera de POST', async () => {
  const { handler, tripId } = handlerWith({ isCloudinaryConfigured: () => false });
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) } }, res);
  assert.equal(res.statusCode, 503);

  const get = response();
  await handler({ method: 'GET', query: { tripId: String(tripId) } }, get);
  assert.equal(get.statusCode, 405);
});
