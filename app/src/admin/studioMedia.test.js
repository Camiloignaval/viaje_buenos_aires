import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fitWithin, listImageSlots, setImageAtSlot, uploadStoryImage, validateImageFile } from './studioMedia.js';

const pkg = {
  storyId: 'story-1',
  chapters: [
    { id: 'c1', order: 1, title: 'Llegar', activities: [{ id: 'a1', title: 'Café' }, { id: 'a2', title: 'Paseo', image: 'https://x/a2.jpg' }] },
    { id: 'c2', order: 2, title: 'Volver', assets: { heroImage: 'https://x/c2.jpg' } },
  ],
};

test('listImageSlots expone portada y héroe por día (y actividades si se pide)', () => {
  const slots = listImageSlots(pkg);
  assert.deepEqual(slots.map((slot) => slot.key), ['cover', 'chapter:0', 'chapter:1']);
  assert.equal(slots[2].current, 'https://x/c2.jpg');
  assert.match(slots[1].label, /Día 1 — Llegar/);

  const withActivities = listImageSlots(pkg, { includeActivities: true });
  assert.deepEqual(withActivities.map((slot) => slot.key), ['cover', 'chapter:0', 'activity:0:0', 'activity:0:1', 'chapter:1']);
  assert.equal(withActivities[3].current, 'https://x/a2.jpg');
});

test('setImageAtSlot escribe en los campos que lee la app sin mutar el original', () => {
  const cover = setImageAtSlot(pkg, 'cover', 'https://cdn/cover.jpg');
  assert.equal(cover.assets.heroImage, 'https://cdn/cover.jpg');
  assert.equal(pkg.assets, undefined);

  const day = setImageAtSlot(pkg, 'chapter:1', 'https://cdn/d2.jpg');
  assert.equal(day.chapters[1].assets.heroImage, 'https://cdn/d2.jpg');
  assert.equal(pkg.chapters[1].assets.heroImage, 'https://x/c2.jpg');

  const activity = setImageAtSlot(pkg, 'activity:0:0', 'https://cdn/a1.jpg');
  assert.equal(activity.chapters[0].activities[0].image, 'https://cdn/a1.jpg');

  assert.throws(() => setImageAtSlot(pkg, 'chapter:9', 'https://cdn/x.jpg'), /capítulo/);
  assert.throws(() => setImageAtSlot(pkg, 'cover', 'http://inseguro/x.jpg'), /https/);
  assert.throws(() => setImageAtSlot(pkg, 'otro', 'https://cdn/x.jpg'), /desconocido/);
});

test('las rutas de media coinciden con la historia de Buenos Aires', () => {
  const story = JSON.parse(readFileSync(new URL('../content/stories/buenos-aires-2026/story.json', import.meta.url), 'utf8'));
  assert.equal(typeof story.assets.heroImage, 'string');
  assert.equal(typeof story.chapters[0].assets.heroImage, 'string');
  assert.ok(story.chapters[0].activities.some((activity) => typeof activity.image === 'string'));
});

test('validateImageFile acepta JPG/PNG/WebP de hasta 10 MB', () => {
  assert.equal(validateImageFile({ type: 'image/jpeg', size: 1000 }), null);
  assert.equal(validateImageFile({ type: 'image/webp', size: 10 * 1024 * 1024 }), null);
  assert.match(validateImageFile({ type: 'image/gif', size: 10 }), /JPG, PNG o WebP/);
  assert.match(validateImageFile({ type: 'image/png', size: 10 * 1024 * 1024 + 1 }), /10 MB/);
  assert.match(validateImageFile(null), /Elige/);
});

test('fitWithin reduce a 2000 px sin agrandar', () => {
  assert.deepEqual(fitWithin(4000, 3000), { width: 2000, height: 1500 });
  assert.deepEqual(fitWithin(1200, 800), { width: 1200, height: 800 });
});

test('uploadStoryImage envía tripId e imagen a /api/admin/media-upload', async () => {
  let request;
  const fetchImpl = async (path, init) => {
    request = { path, init };
    return { ok: true, json: async () => ({ url: 'https://cdn/x.jpg' }) };
  };
  const result = await uploadStoryImage({ tripId: 't1', dataUrl: 'data:image/jpeg;base64,AA==', requestOptions: { token: 'k', fetchImpl } });
  assert.equal(result.url, 'https://cdn/x.jpg');
  assert.equal(request.path, '/api/admin/media-upload');
  assert.deepEqual(JSON.parse(request.init.body), { tripId: 't1', image: 'data:image/jpeg;base64,AA==' });
});
