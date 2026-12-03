import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectId } from 'mongodb';
import {
  cloudinaryUploadOptions,
  createMediaAssetDocument,
  destroyUnreferencedTripMedia,
  directUploadPublicId,
  directUploadViolation,
  isTripDirectUploadPublicId,
  normalizeMediaUploadInput,
  publicMediaAsset,
  userMediaFolder,
} from './platformMedia.js';

test('normalizeMediaUploadInput acepta imágenes dataUrl y memoryLegacyId opcional', () => {
  const input = normalizeMediaUploadInput({ type: 'image', dataUrl: 'data:image/jpeg;base64,abc', memoryLegacyId: ' m1 ' });

  assert.deepEqual(input, { type: 'image', dataUrl: 'data:image/jpeg;base64,abc', memoryLegacyId: 'm1' });
});

test('normalizeMediaUploadInput acepta videos dataUrl para MVP', () => {
  const input = normalizeMediaUploadInput({ type: 'video', dataUrl: 'data:video/mp4;base64,abc' });

  assert.equal(input.type, 'video');
  assert.equal(input.memoryLegacyId, null);
});

test('normalizeMediaUploadInput rechaza type o dataUrl inconsistentes', () => {
  assert.throws(() => normalizeMediaUploadInput({ type: 'audio', dataUrl: 'data:audio/mp3;base64,abc' }), /image o video/);
  assert.throws(() => normalizeMediaUploadInput({ type: 'image', dataUrl: 'data:video/mp4;base64,abc' }), /Imagen inv.lida/);
});

test('cloudinaryUploadOptions usa carpeta alaia/trips/{tripId}', () => {
  assert.deepEqual(cloudinaryUploadOptions({ tripId: 'trip-1', type: 'video' }), {
    folder: userMediaFolder('trip-1'),
    resource_type: 'video',
  });
});

test('createMediaAssetDocument crea contrato MediaAsset persistible', () => {
  const tripId = new ObjectId();
  const userId = new ObjectId();
  const doc = createMediaAssetDocument({
    tripId,
    userId,
    input: { type: 'image', memoryLegacyId: 'm1' },
    uploadResult: { secure_url: 'https://cdn/img.jpg', public_id: 'alaia/trips/x/img', resource_type: 'image', format: 'jpg', bytes: 123, width: 10, height: 20 },
    now: '2026-01-01T00:00:00.000Z',
  });

  assert.equal(String(doc.tripId), String(tripId));
  assert.equal(String(doc.uploadedByUserId), String(userId));
  assert.equal(doc.memoryLegacyId, 'm1');
  assert.equal(doc.url, 'https://cdn/img.jpg');
  assert.equal(doc.provider, 'cloudinary');
});

test('publicMediaAsset serializa ObjectId sin exponer campos internos extra', () => {
  const id = new ObjectId();
  const tripId = new ObjectId();
  const userId = new ObjectId();
  const asset = publicMediaAsset({
    _id: id,
    tripId,
    uploadedByUserId: userId,
    memoryLegacyId: null,
    type: 'video',
    url: 'https://cdn/video.mp4',
    publicId: 'p1',
    provider: 'cloudinary',
    resourceType: 'video',
    format: 'mp4',
    bytes: 456,
    width: 1920,
    height: 1080,
    duration: 3.2,
    createdAt: 'now',
    updatedAt: 'now',
  });

  assert.equal(asset.id, String(id));
  assert.equal(asset.tripId, String(tripId));
  assert.equal(asset.uploadedByUserId, String(userId));
});

test('isTripDirectUploadPublicId acepta solo ids firmados para ese viaje', () => {
  const hex = 'c'.repeat(32);
  assert.equal(isTripDirectUploadPublicId('t1', `alaia/trips/t1/m_${hex}`), true);
  assert.equal(isTripDirectUploadPublicId('t1', `alaia/trips/t2/m_${hex}`), false);
  assert.equal(isTripDirectUploadPublicId('t1', `alaia/trips/t1/../t2/m_${hex}`), false);
  assert.equal(isTripDirectUploadPublicId('t1', 'alaia/trips/t1/cualquiera'), false);
  assert.throws(() => directUploadPublicId('t1', 'corto'), /32 hex/);
});

test('directUploadViolation valida formato y tamaño reales', () => {
  assert.equal(directUploadViolation({ resource_type: 'image', format: 'jpg', bytes: 1000 }), null);
  assert.match(directUploadViolation({ resource_type: 'image', format: 'gif', bytes: 1000 }), /formato/);
  assert.match(directUploadViolation({ resource_type: 'image', format: 'png', bytes: 16 * 1024 * 1024 }), /tamaño/);
  assert.match(directUploadViolation({ resource_type: 'video', format: 'mp4' }), /imagen/);
});

test('destroyUnreferencedTripMedia borra en Cloudinary y en Mongo; si falla queda pendiente', async () => {
  const tripId = new ObjectId();
  const assets = [
    { _id: 'a1', tripId, url: 'https://x/1.jpg', publicId: 'alaia/trips/t/m_1', resourceType: 'image' },
    { _id: 'a2', tripId, url: 'https://x/2.jpg', publicId: 'alaia/trips/t/m_2', resourceType: 'image' },
  ];
  let findFilter;
  const deleted = [];
  const updated = [];
  const mediaAssets = {
    find(filter) { findFilter = filter; return { limit: () => ({ toArray: async () => assets }) }; },
    async deleteOne(filter) { deleted.push(filter._id); },
    async updateOne(filter, update) { updated.push({ id: filter._id, update }); },
  };
  const cloudinary = {
    uploader: {
      destroy: async (publicId) => {
        if (publicId.endsWith('m_2')) throw new Error('cloudinary caído');
        return { result: 'ok' };
      },
    },
  };

  const outcome = await destroyUnreferencedTripMedia({
    mediaAssets, cloudinary, tripId, urls: ['https://x/1.jpg', 'https://x/2.jpg'], now: '2027-01-01T00:00:00.000Z', logger: { warn() {} },
  });

  assert.deepEqual(outcome, { deleted: 1, pending: 1 });
  assert.deepEqual(deleted, ['a1']);
  assert.equal(updated[0].id, 'a2');
  assert.equal(updated[0].update.$set.deletionPendingAt, '2027-01-01T00:00:00.000Z');
  // Siempre acotado al viaje.
  assert.equal(String(findFilter.$or[0].tripId), String(tripId));
  assert.equal(String(findFilter.$or[1].tripId), String(tripId));
});

