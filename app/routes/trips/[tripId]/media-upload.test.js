import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import { v2 as cloudinarySdk } from 'cloudinary';
import { createMediaUploadHandler } from './media-upload.js';

const SECRET = 'shh-secret';
const CLOUD = 'demo-cloud';

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {},
  };
}

function cloudinarySignature(publicId, version) {
  return cloudinarySdk.utils.api_sign_request({ public_id: publicId, version }, SECRET, null, 1);
}

function setup({ resource, resourceError, existing = null } = {}) {
  const tripId = new ObjectId();
  const userId = new ObjectId();
  const inserted = [];
  const destroyed = [];
  const cloudinary = {
    utils: {
      verify_api_response_signature: (publicId, version, signature) => signature === cloudinarySignature(publicId, version),
    },
    api: {
      resource: async () => {
        if (resourceError) throw resourceError;
        return resource;
      },
    },
    uploader: {
      destroy: async (publicId) => { destroyed.push(publicId); return { result: 'ok' }; },
      upload: async () => { throw new Error('no debería subir base64 acá'); },
    },
  };
  const handler = createMediaUploadHandler({
    applyCors: () => false,
    requireTripRole: async () => ({ user: { userId: String(userId) }, trip: { _id: tripId }, role: 'editor' }),
    isCloudinaryConfigured: () => true,
    getCloudinary: () => cloudinary,
    getMediaAssetsCollection: async () => ({
      async findOne() { return existing; },
      async insertOne(doc) { inserted.push(doc); return { insertedId: new ObjectId() }; },
    }),
    env: { CLOUDINARY_CLOUD_NAME: CLOUD },
    logger: { warn() {} },
  });
  return { handler, tripId, inserted, destroyed };
}

function directBody(tripId, overrides = {}) {
  const publicId = `alaia/trips/${tripId}/m_${'b'.repeat(32)}`;
  const version = '1800000001';
  return {
    type: 'image',
    publicId,
    version,
    signature: cloudinarySignature(publicId, version),
    secureUrl: `https://res.cloudinary.com/${CLOUD}/image/upload/v${version}/${publicId}.jpg`,
    memoryLegacyId: 'm1',
    ...overrides,
  };
}

test('media-upload (directa): registra un asset firmado por Cloudinary dentro de la carpeta del viaje', async () => {
  const resource = { resource_type: 'image', format: 'jpg', bytes: 2_000_000, width: 2000, height: 1500 };
  const { handler, tripId, inserted } = setup({ resource });
  const body = directBody(tripId);
  Object.assign(resource, { public_id: body.publicId, secure_url: body.secureUrl });
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) }, body }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].memoryLegacyId, 'm1');
  assert.equal(inserted[0].bytes, 2_000_000);
  assert.match(res.body.mediaAsset.url, /^https:\/\/res\.cloudinary\.com\//);
});

test('media-upload (directa): rechaza un public_id de otro viaje', async () => {
  const { handler, tripId, inserted } = setup({ resource: {} });
  const otherTrip = new ObjectId();
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) }, body: directBody(otherTrip) }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(inserted.length, 0);
});

test('media-upload (directa): rechaza una respuesta sin la firma de Cloudinary', async () => {
  const { handler, tripId, inserted } = setup({ resource: {} });
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) }, body: directBody(tripId, { signature: 'f'.repeat(40) }) }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(inserted.length, 0);
});

test('media-upload (directa): una foto demasiado grande se borra de Cloudinary y no se registra', async () => {
  const { handler, tripId, inserted, destroyed } = setup({ resource: { resource_type: 'image', format: 'jpg', bytes: 40 * 1024 * 1024 } });
  const res = response();
  const body = directBody(tripId);
  await handler({ method: 'POST', query: { tripId: String(tripId) }, body }, res);
  assert.equal(res.statusCode, 422);
  assert.deepEqual(destroyed, [body.publicId]);
  assert.equal(inserted.length, 0);
});

test('media-upload (directa): el asset inexistente (404 del Admin API) es 422', async () => {
  const { handler, tripId } = setup({ resourceError: { error: { http_code: 404 } } });
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) }, body: directBody(tripId) }, res);
  assert.equal(res.statusCode, 422);
});

test('media-upload (directa): si el Admin API falla, alcanza con la respuesta firmada + secure_url coherente', async () => {
  const { handler, tripId, inserted } = setup({ resourceError: new Error('rate limited') });
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) }, body: directBody(tripId) }, res);
  assert.equal(res.statusCode, 201);
  assert.equal(inserted[0].format, 'jpg');

  const forged = response();
  await handler({
    method: 'POST',
    query: { tripId: String(tripId) },
    body: directBody(tripId, { secureUrl: 'https://evil.example/x.jpg' }),
  }, forged);
  assert.equal(forged.statusCode, 422);
});

test('media-upload (directa): un reintento devuelve el asset ya registrado sin duplicarlo', async () => {
  const tripObjectId = new ObjectId();
  const existing = {
    _id: new ObjectId(), tripId: tripObjectId, uploadedByUserId: new ObjectId(), type: 'image',
    url: 'https://res.cloudinary.com/x.jpg', publicId: 'p', provider: 'cloudinary',
  };
  const { handler, tripId, inserted } = setup({ existing, resource: {} });
  const res = response();
  await handler({ method: 'POST', query: { tripId: String(tripId) }, body: directBody(tripId) }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.mediaAsset.url, existing.url);
  assert.equal(inserted.length, 0);
});
