import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GEOCODE_SPACING_MS,
  activitiesMissingCoordinates,
  applySuggestedOrder,
  geocodeMissingCoordinates,
  geocodePlace,
  startPointFromBrief,
} from './studioRoutes.js';

function pkg() {
  return {
    metadata: { destination: 'Lisboa', destinationCountryCode: 'PT' },
    placesCatalog: { restaurants: [{ id: 'p1', name: 'O Velho Eurico', location: { coordinates: { lat: 38.713, lng: -9.1348 } } }] },
    chapters: [
      {
        id: 'chapter-1',
        order: 1,
        title: 'Día',
        activities: [
          { id: 'a', title: 'Sé', timeWindow: '10:00', location: { name: 'Sé de Lisboa' } },
          { id: 'b', title: 'Almuerzo', timeWindow: '13:00', relatedPlaceId: 'p1' },
          { id: 'c', title: 'Torre de Belém', timeWindow: '16:00' },
          { id: 'd', title: 'Ya ubicado', timeWindow: '18:00', location: { name: 'X', coordinates: { lat: 38.7, lng: -9.14 } } },
        ],
      },
    ],
  };
}

test('activitiesMissingCoordinates usa el nombre del lugar y respeta los Places con coordenadas', () => {
  assert.deepEqual(activitiesMissingCoordinates(pkg()), [
    { chapterId: 'chapter-1', activityId: 'a', query: 'Sé de Lisboa' },
    { chapterId: 'chapter-1', activityId: 'c', query: 'Torre de Belém' },
  ]);
});

test('geocodeMissingCoordinates espacia las llamadas, escribe coordenadas y sigue ante fallos', async () => {
  const sleeps = [];
  const queries = [];
  const progress = [];
  const results = {
    'Sé de Lisboa': { result: { coordinates: { lat: 38.70991234567, lng: -9.1334 }, neighborhood: 'Alfama' } },
    'Torre de Belém': { result: null },
  };
  const original = pkg();
  const { storyPackage, found, notFound } = await geocodeMissingCoordinates(original, {
    geocode: async (params) => (queries.push(params), results[params.q]),
    city: 'Lisboa',
    country: 'PT',
    sleep: async (ms) => sleeps.push(ms),
    onProgress: (event) => progress.push(event.done),
  });
  assert.deepEqual(queries, [
    { q: 'Sé de Lisboa', city: 'Lisboa', country: 'PT' },
    { q: 'Torre de Belém', city: 'Lisboa', country: 'PT' },
  ]);
  assert.deepEqual(sleeps, [GEOCODE_SPACING_MS]);
  assert.ok(GEOCODE_SPACING_MS >= 1100);
  assert.deepEqual(progress, [0, 1, 2]);
  assert.equal(found.length, 1);
  assert.deepEqual(notFound.map((entry) => entry.activityId), ['c']);
  assert.deepEqual(storyPackage.chapters[0].activities[0].location, {
    name: 'Sé de Lisboa',
    coordinates: { lat: 38.709912, lng: -9.1334 },
    neighborhood: 'Alfama',
  });
  assert.equal(original.chapters[0].activities[0].location.coordinates, undefined, 'no muta el original');
});

test('startPointFromBrief: alojamiento del brief, luego el de la historia, luego el centro', () => {
  assert.deepEqual(startPointFromBrief({ accommodation: { latitude: 1, longitude: 2 }, destination: { latitude: 3, longitude: 4 } }), { lat: 1, lng: 2 });
  assert.deepEqual(startPointFromBrief(null, { metadata: { accommodation: { coordinates: { lat: 5, lng: 6 } } } }), { lat: 5, lng: 6 });
  assert.deepEqual(startPointFromBrief({ destination: { latitude: 3, longitude: 4 } }), { lat: 3, lng: 4 });
  assert.equal(startPointFromBrief(null, null), null);
});

test('applySuggestedOrder reordena solo el capítulo indicado y reparte las horas', () => {
  const next = applySuggestedOrder(pkg(), 'chapter-1', ['c', 'a', 'b', 'd']);
  assert.deepEqual(next.chapters[0].activities.map((a) => [a.id, a.timeWindow]), [
    ['c', '10:00'],
    ['a', '13:00'],
    ['b', '16:00'],
    ['d', '18:00'],
  ]);
});

test('geocodePlace llama al endpoint de administración con los parámetros', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => (calls.push({ url, init }), { ok: true, status: 200, json: async () => ({ result: null }) });
  await geocodePlace({ q: 'Sé de Lisboa', city: 'Lisboa', country: 'PT' }, { token: 'tok', fetchImpl });
  assert.equal(calls[0].url, '/api/admin/geocode?q=S%C3%A9+de+Lisboa&city=Lisboa&country=PT');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
});
