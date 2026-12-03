import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buenosAiresStoryManifest } from '../src/content/stories/buenos-aires-2026/manifest.js';
import {
  createStoryRegistry,
  getBaseStory,
  isBaseStoryCompatibleWithTrip,
  isRegisteredBaseStory,
  listBaseStories,
  listBaseStoryIds,
  compatibilityFromTrip,
  matchesStoryCompatibility,
  setCatalogStoriesCollectionProvider,
  upsertRuntimeStory,
} from './platformStories.js';

const BA_ID = 'ba-2026';
const compatibleTrip = {
  destination: { countryCode: 'AR', cityName: 'Buenos Aires' },
  startDateTime: '2026-07-18T09:30',
  endDateTime: '2026-07-21T22:00',
};

test('catálogo por manifests expone el paquete editorial publicado', async () => {
  const stories = await listBaseStories();
  const ba = stories.find((story) => story.storyId === BA_ID);
  assert.equal(ba.packageStoryId, 'story-ba-2026');
  assert.equal(ba.immutable, true);
  assert.equal(ba.source, 'base');
  assert.match(ba.mediaBasePath, /buenos-aires-2026\/media/);
});

test('getBaseStory traduce catalogId a StoryPackage.storyId sin confundir identidades', async () => {
  const story = await getBaseStory(BA_ID);
  assert.equal(story.storyId, BA_ID);
  assert.equal(story.storyPackage.storyId, 'story-ba-2026');
  assert.equal(story.storyPackage.metadata.destination, 'Buenos Aires');
});

test('id desconocido devuelve null y nunca usa una historia default', async () => {
  assert.equal(await getBaseStory('destino-inexistente'), null);
  assert.equal(await getBaseStory(undefined), null);
  assert.equal(await isRegisteredBaseStory('destino-inexistente'), false);
  assert.deepEqual(listBaseStoryIds(), [BA_ID]);
});

test('compatibilidad valida destino y fechas pero no selecciona historias', async () => {
  assert.equal(await isBaseStoryCompatibleWithTrip(BA_ID, compatibleTrip), true);
  assert.equal(await isBaseStoryCompatibleWithTrip(BA_ID, { ...compatibleTrip, destination: { countryCode: 'FR', cityName: 'Paris' } }), false);
  assert.equal(await isBaseStoryCompatibleWithTrip(BA_ID, { ...compatibleTrip, startDateTime: '2026-08-01T09:30' }), false);
});

test('la media requerida por el paquete existe bajo su namespace editorial', async () => {
  for (const reference of buenosAiresStoryManifest.media.required) {
    assert.ok(reference.startsWith(`${buenosAiresStoryManifest.media.basePath}/`));
    await access(resolve('public', reference));
  }
});

function manifest(catalogId) {
  return {
    catalogId,
    storyPackageId: `story-${catalogId}`,
    status: 'published',
    packageUrl: new URL(`file:///${catalogId}.json`),
    selection: { title: catalogId, destination: 'Ejemplo' },
    compatibility: {},
    media: { basePath: `content/${catalogId}`, required: [] },
  };
}

test('createStoryRegistry es extensible por datos y rechaza ids duplicados', () => {
  const registry = createStoryRegistry([manifest('story-a'), manifest('story-b')]);
  assert.equal(registry.size, 2);
  assert.throws(() => createStoryRegistry([manifest('story-a'), manifest('story-a')]), /id duplicado/);
});

// --- Catálogo runtime (Mongo) -------------------------------------------------

function fakeCatalogCollection(initial = []) {
  const docs = [...initial];
  const matches = (doc, filter) => Object.entries(filter).every(([key, value]) => doc[key] === value);
  return {
    docs,
    async createIndex() {},
    async findOne(filter) {
      return docs.find((doc) => matches(doc, filter)) ?? null;
    },
    find(filter) {
      return { toArray: async () => docs.filter((doc) => matches(doc, filter)) };
    },
    async updateOne(filter, update, { upsert } = {}) {
      let doc = docs.find((item) => matches(item, filter));
      if (!doc && upsert) {
        doc = { ...filter, ...update.$setOnInsert };
        docs.push(doc);
      }
      Object.assign(doc, update.$set);
      return { matchedCount: 1 };
    },
  };
}

function runtimePackage(tripId) {
  return {
    storyId: `story-${tripId}`,
    schemaVersion: '1.4',
    metadata: { destination: 'Lisboa', title: 'Lisboa, 2027', travelDates: { start: '2027-03-01', end: '2027-03-02' }, language: 'es' },
    storyMood: { primary: 'calm' },
    unlockRulesDefault: { requiresDateReached: true },
    chapters: [{ id: 'chapter-1', order: 1, title: 'Llegar' }, { id: 'chapter-2', order: 2, title: 'Volver' }],
    baseCopy: { welcomeMessage: 'Hola', dailyOpenTemplate: 'Buenos días', dailyCloseTemplate: 'Descansen' },
  };
}

const LISBON_TRIP = {
  _id: 'abc123',
  destination: { countryCode: 'PT', cityName: 'Lisboa' },
  startDateTime: '2027-03-01T10:00',
  endDateTime: '2027-03-02T20:00',
};

test('catálogo runtime: publicar en Mongo y resolver con fallback sin tocar el estático', async () => {
  const collection = fakeCatalogCollection();
  setCatalogStoriesCollectionProvider(async () => collection);
  try {
    const catalogId = await upsertRuntimeStory({ trip: LISBON_TRIP, storyPackage: runtimePackage('abc123'), now: '2026-12-02T00:00:00.000Z' });
    assert.equal(catalogId, 'trip-abc123');
    assert.deepEqual(collection.docs[0].compatibility.travelDates, { start: '2027-03-01', end: '2027-03-02' });
    assert.equal(collection.docs[0].createdAt, '2026-12-02T00:00:00.000Z');

    const story = await getBaseStory('trip-abc123');
    assert.equal(story.storyId, 'trip-abc123');
    assert.equal(story.packageStoryId, 'story-abc123');
    assert.equal(story.source, 'runtime');
    assert.equal(await isRegisteredBaseStory('trip-abc123'), true);
    assert.equal(await isBaseStoryCompatibleWithTrip('trip-abc123', LISBON_TRIP), true);
    assert.equal(await isBaseStoryCompatibleWithTrip('trip-abc123', compatibleTrip), false);

    // El estático sigue intacto y nunca consulta Mongo.
    assert.equal((await getBaseStory(BA_ID)).storyPackage.storyId, 'story-ba-2026');
    const ids = (await listBaseStories()).map((item) => item.storyId);
    assert.deepEqual(ids, [BA_ID, 'trip-abc123']);
  } finally {
    setCatalogStoriesCollectionProvider(null);
  }
});

test('catálogo runtime: un id estático no se puede pisar desde Mongo', async () => {
  const collection = fakeCatalogCollection([{ catalogId: BA_ID, status: 'published', storyPackage: runtimePackage('x') }]);
  setCatalogStoriesCollectionProvider(async () => collection);
  try {
    assert.equal((await getBaseStory(BA_ID)).storyPackage.storyId, 'story-ba-2026');
  } finally {
    setCatalogStoriesCollectionProvider(null);
  }
});

test('compatibilityFromTrip y matchesStoryCompatibility derivan destino y fechas del viaje', () => {
  const compatibility = compatibilityFromTrip(LISBON_TRIP);
  assert.deepEqual(compatibility.destinationCountryCodes, ['PT']);
  assert.equal(matchesStoryCompatibility(compatibility, LISBON_TRIP), true);
  assert.equal(matchesStoryCompatibility(compatibility, { ...LISBON_TRIP, endDateTime: '2027-03-03T10:00' }), false);
});
