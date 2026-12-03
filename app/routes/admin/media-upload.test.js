import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import { apiRoutes } from '../../lib/apiRoutes.js';
import {
  MAX_STORY_IMAGE_BYTES,
  createAdminMediaUploadHandler,
  storyImageFolder,
  storyImageUploadOptions,
  validateStoryImage,
} from './media-upload.js';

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

const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const jpegDataUrl = `data:image/jpeg;base64,${jpegBytes.toString('base64')}`;
const tripId = String(new ObjectId());

function fakeCloudinary() {
  const uploads = [];
  return {
    uploads,
    uploader: {
      async upload(file, options) {
        uploads.push({ file, options });
        return { public_id: `${options.folder}/abc`, version: 7, secure_url: 'https://res.cloudinary.com/demo/image/upload/v7/abc.jpg', width: 2000, height: 1333, bytes: 1234 };
      },
    },
    url(publicId, options) {
      return `https://res.cloudinary.com/demo/image/upload/f_${options.fetch_format},q_${options.quality}/v${options.version}/${publicId}`;
    },
  };
}

function handler({ authorize = async () => ({ via: 'token' }), configured = () => true, cloudinary = fakeCloudinary() } = {}) {
  return createAdminMediaUploadHandler({
    applyCors: () => false,
    requireAdmin: authorize,
    isCloudinaryConfigured: configured,
    getCloudinary: () => cloudinary,
  });
}

test('apiRoutes registra /api/admin/media-upload una sola vez', () => {
  assert.equal(apiRoutes.filter((route) => route.path === '/api/admin/media-upload').length, 1);
});

test('validateStoryImage acepta JPG/PNG/WebP reales y rechaza el resto', () => {
  assert.equal(validateStoryImage(jpegDataUrl).ok, true);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
  assert.equal(validateStoryImage(`data:image/png;base64,${png.toString('base64')}`).ok, true);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
  assert.equal(validateStoryImage(`data:image/webp;base64,${webp.toString('base64')}`).ok, true);

  assert.equal(validateStoryImage('').status, 400);
  assert.equal(validateStoryImage('data:image/gif;base64,R0lGOD').status, 415);
  assert.equal(validateStoryImage(`data:video/mp4;base64,${jpegBytes.toString('base64')}`).status, 415);
  // Extensión/MIME que miente: firma de PNG declarada como JPEG.
  assert.equal(validateStoryImage(`data:image/jpeg;base64,${png.toString('base64')}`).status, 415);
  const big = Buffer.concat([jpegBytes, Buffer.alloc(MAX_STORY_IMAGE_BYTES)]);
  assert.equal(validateStoryImage(`data:image/jpeg;base64,${big.toString('base64')}`).status, 413);
});

test('storyImageUploadOptions usa la carpeta de la historia del viaje y limita a 2000 px', () => {
  assert.equal(storyImageFolder('abc'), 'alaia/stories/trip-abc');
  const options = storyImageUploadOptions('abc');
  assert.equal(options.folder, 'alaia/stories/trip-abc');
  assert.equal(options.resource_type, 'image');
  assert.deepEqual(options.transformation, [{ width: 2000, height: 2000, crop: 'limit', quality: 'auto' }]);
});

test('media-upload exige admin, POST y Cloudinary configurado', async () => {
  const denied = response();
  await handler({ authorize: async (req, res) => { res.status(403).json({ error: 'No' }); return null; } })(
    { method: 'POST', body: { tripId, image: jpegDataUrl } },
    denied,
  );
  assert.equal(denied.statusCode, 403);

  const wrongMethod = response();
  await handler()({ method: 'GET' }, wrongMethod);
  assert.equal(wrongMethod.statusCode, 405);

  const unconfigured = response();
  await handler({ configured: () => false })({ method: 'POST', body: { tripId, image: jpegDataUrl } }, unconfigured);
  assert.equal(unconfigured.statusCode, 503);
});

test('media-upload valida tripId e imagen antes de subir', async () => {
  const cloudinary = fakeCloudinary();
  const badTrip = response();
  await handler({ cloudinary })({ method: 'POST', body: { tripId: 'nope', image: jpegDataUrl } }, badTrip);
  assert.equal(badTrip.statusCode, 400);

  const badImage = response();
  await handler({ cloudinary })({ method: 'POST', body: { tripId, image: 'data:text/plain;base64,aG9sYQ==' } }, badImage);
  assert.equal(badImage.statusCode, 415);
  assert.equal(cloudinary.uploads.length, 0);
});

test('media-upload sube a alaia/stories/trip-<id> y devuelve URL https con f_auto,q_auto', async () => {
  const cloudinary = fakeCloudinary();
  const res = response();
  await handler({ cloudinary })({ method: 'POST', body: { tripId, image: jpegDataUrl } }, res);
  assert.equal(res.statusCode, 201);
  assert.equal(cloudinary.uploads[0].options.folder, `alaia/stories/trip-${tripId}`);
  assert.match(res.body.url, /^https:\/\/.*f_auto,q_auto/);
  assert.equal(res.body.publicId, `alaia/stories/trip-${tripId}/abc`);
});

test('media-upload responde 502 si Cloudinary rechaza la subida', async () => {
  const cloudinary = fakeCloudinary();
  cloudinary.uploader.upload = async () => { throw { http_code: 400, message: 'Invalid image file' }; };
  const res = response();
  await handler({ cloudinary })({ method: 'POST', body: { tripId, image: jpegDataUrl } }, res);
  assert.equal(res.statusCode, 502);
});
