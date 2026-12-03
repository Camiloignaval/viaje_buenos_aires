import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activityCoordinates,
  analyzeStoryRoutes,
  applyDayOrder,
  dayRouteKm,
  haversineKm,
  isAnchoredActivity,
  isFixedActivity,
  normalizeCoordinates,
  optimizeDayOrder,
  placesIndex,
  storyRouteWarnings,
  tripStartPoint,
} from './routePlanner.js';
import { buildDayDirectionsUrl, dayStops } from './dayDirections.js';

// Puntos reales de Lisboa (aprox.).
const HOTEL = { lat: 38.7148, lng: -9.1405 }; // Chiado
const BELEM = { lat: 38.6916, lng: -9.2160 }; // Mosteiro dos Jerónimos
const ALFAMA = { lat: 38.7139, lng: -9.1334 }; // Sé de Lisboa
const GRACA = { lat: 38.7163, lng: -9.1316 }; // Miradouro de Santa Luzia
const LXF = { lat: 38.7036, lng: -9.1784 }; // LX Factory

function act(id, coordinates, extra = {}) {
  return { id, title: id, ...(coordinates ? { location: { name: id, coordinates } } : {}), ...extra };
}

test('haversineKm mide distancias reales y rechaza coordenadas inválidas', () => {
  assert.equal(haversineKm(HOTEL, HOTEL), 0);
  const km = haversineKm(HOTEL, BELEM);
  assert.ok(km > 6.5 && km < 7.2, `Chiado → Belém ≈ 6.9 km (dio ${km})`);
  assert.ok(Number.isNaN(haversineKm({ lat: 'x' }, HOTEL)));
  assert.deepEqual(normalizeCoordinates({ latitude: 1, longitude: 2 }), { lat: 1, lng: 2 });
  assert.equal(normalizeCoordinates({ lat: 120, lng: 0 }), null);
});

test('las coordenadas pueden venir del Place relacionado en placesCatalog', () => {
  const pkg = { placesCatalog: { restaurants: [{ id: 'p1', name: 'P', location: { coordinates: ALFAMA } }] } };
  const places = placesIndex(pkg);
  assert.deepEqual(activityCoordinates({ id: 'a', relatedPlaceId: 'p1' }, places), ALFAMA);
  assert.equal(activityCoordinates({ id: 'b' }, places), null);
});

test('isFixedActivity: fixedTime o reserva necesaria; "Recomendada" no fija', () => {
  assert.equal(isFixedActivity({ fixedTime: true }), true);
  assert.equal(isFixedActivity({ practical: { reservation: true } }), true);
  assert.equal(isFixedActivity({ practical: { reservation: 'Necesaria, con hora' } }), true);
  assert.equal(isFixedActivity({ practical: { reservation: 'No suele ser necesaria' } }), false);
  assert.equal(isFixedActivity({ practical: { reservation: 'Recomendada' } }), false);
  assert.equal(isFixedActivity({}), false);
});

test('dayRouteKm suma desde el inicio y salta actividades sin coordenadas', () => {
  const activities = [act('a', ALFAMA), act('sin-coord', null), act('b', BELEM)];
  const expected = haversineKm(HOTEL, ALFAMA) + haversineKm(ALFAMA, BELEM);
  assert.equal(dayRouteKm(activities, { start: HOTEL }), Math.round(expected * 100) / 100);
  assert.equal(dayRouteKm([], { start: HOTEL }), 0);
});

test('optimizeDayOrder evita el ida y vuelta entre barrios', () => {
  // Alfama → Belém → Graça → LX Factory: zigzag.
  const activities = [act('alfama', ALFAMA), act('belem', BELEM), act('graca', GRACA), act('lxf', LXF)];
  const result = optimizeDayOrder(activities, { start: HOTEL });
  assert.equal(result.changed, true);
  assert.ok(result.afterKm < result.beforeKm);
  // Primero el este (Alfama/Graça, junto al hotel), después hacia el oeste.
  assert.deepEqual(result.order, ['graca', 'alfama', 'lxf', 'belem']);
});

test('optimizeDayOrder deja en su lugar las fijas y las que no tienen coordenadas', () => {
  const activities = [
    act('belem', BELEM),
    act('alfama', ALFAMA),
    act('cena', ALFAMA, { fixedTime: true }),
    act('paseo', null),
    act('lxf', LXF),
    act('graca', GRACA),
  ];
  const result = optimizeDayOrder(activities, { start: HOTEL });
  assert.equal(result.order[2], 'cena');
  assert.equal(result.order[3], 'paseo');
  // Antes de la cena (en Alfama) conviene Belém primero y terminar cerca.
  assert.deepEqual(result.order.slice(0, 2), ['belem', 'alfama']);
  assert.ok(result.afterKm <= result.beforeKm);
});

test('optimizeDayOrder no mueve comidas, noche ni atardeceres aunque ahorren km', () => {
  assert.equal(isAnchoredActivity({ category: 'gastronomía' }), true);
  assert.equal(isAnchoredActivity({ title: 'Atardecer en la Senhora do Monte' }), true);
  assert.equal(isAnchoredActivity({ moment: 'Al caer la tarde, atardecer' }), true);
  assert.equal(isAnchoredActivity({ category: 'cultura', title: 'Sé' }), false);
  const activities = [
    act('lxf', LXF),
    act('almuerzo', BELEM, { category: 'gastronomía' }),
    act('alfama', ALFAMA),
    act('atardecer', GRACA, { title: 'Atardecer en Graça' }),
  ];
  const result = optimizeDayOrder(activities, { start: HOTEL });
  assert.deepEqual(result.order, ['lxf', 'almuerzo', 'alfama', 'atardecer']);
  assert.equal(result.changed, false);
});

test('optimizeDayOrder usa heurística (2-opt) con más de 7 movibles y nunca empeora', () => {
  const points = Array.from({ length: 9 }, (_, index) => ({ lat: 38.70 + (index % 3) * 0.01, lng: -9.20 + ((index * 7) % 9) * 0.01 }));
  const activities = points.map((point, index) => act(`p${index}`, point));
  const result = optimizeDayOrder(activities, { start: HOTEL });
  assert.equal(new Set(result.order).size, 9);
  assert.ok(result.afterKm <= result.beforeKm);
});

test('applyDayOrder reasigna horas en orden cronológico y respeta las fijas', () => {
  const chapter = {
    id: 'chapter-2',
    activities: [
      act('belem', BELEM, { timeWindow: '10:00', practical: { howToGetThere: 'Tranvía 15' } }),
      act('alfama', ALFAMA, { timeWindow: '12:30' }),
      act('cena', ALFAMA, { timeWindow: '20:00', fixedTime: true }),
      act('graca', GRACA, { timeWindow: '17:00', practical: { howToGetThere: '10 min a pie desde el anterior', experienceTip: 'x' } }),
    ],
  };
  const next = applyDayOrder(chapter, ['alfama', 'belem', 'cena', 'graca']);
  assert.deepEqual(next.activities.map((a) => [a.id, a.timeWindow]), [
    ['alfama', '10:00'],
    ['belem', '12:30'],
    ['cena', '20:00'],
    ['graca', '17:00'],
  ]);
  // Cambió su predecesora: el "cómo llegar" ya no es cierto.
  assert.equal(next.activities[1].practical.howToGetThere, undefined);
  // graca conserva su predecesora (cena): su texto queda.
  assert.equal(next.activities[3].practical.howToGetThere, '10 min a pie desde el anterior');
  assert.equal(chapter.activities[0].id, 'belem', 'no muta el original');
  assert.throws(() => applyDayOrder(chapter, ['cena', 'belem', 'alfama', 'graca']), /fija/);
  assert.throws(() => applyDayOrder(chapter, ['belem']), /no coincide/);
});

test('tripStartPoint prefiere el alojamiento y cae al centro de la ciudad', () => {
  assert.deepEqual(tripStartPoint({ accommodation: { latitude: 1, longitude: 2 }, destination: { latitude: 3, longitude: 4 } }), { lat: 1, lng: 2 });
  assert.deepEqual(tripStartPoint({ destination: { latitude: 3, longitude: 4 } }), { lat: 3, lng: 4 });
  assert.equal(tripStartPoint({}), null);
});

test('analyzeStoryRoutes sugiere solo con ahorro ≥ 20 % y ≥ 1 km', () => {
  const pkg = {
    chapters: [
      { id: 'chapter-2', order: 2, title: 'Zigzag', activities: [act('alfama', ALFAMA), act('belem', BELEM), act('graca', GRACA), act('lxf', LXF)] },
      { id: 'chapter-1', order: 1, title: 'Bien', activities: [act('a1', ALFAMA), act('a2', GRACA), act('x', null)] },
    ],
  };
  const report = analyzeStoryRoutes(pkg, { start: HOTEL });
  assert.deepEqual(report.map((r) => r.chapterId), ['chapter-1', 'chapter-2']);
  assert.equal(report[0].suggestion, null);
  assert.deepEqual(report[0].missingCoordinates, ['x']);
  assert.match(report[1].suggestion, /Zigzag/);
  const warnings = storyRouteWarnings(pkg, { start: HOTEL });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].chapterId, 'chapter-2');
});

test('buildDayDirectionsUrl arma direcciones desde el alojamiento, a pie si es corto', () => {
  const pkg = {
    metadata: { destination: 'Lisboa', accommodation: { name: 'Hotel do Chiado', coordinates: HOTEL } },
    chapters: [],
  };
  const chapter = { id: 'c', activities: [act('alfama', ALFAMA), { id: 'n', title: 'n', location: { name: 'Miradouro da Graça' } }, act('graca', GRACA)] };
  const url = new URL(buildDayDirectionsUrl(chapter, pkg));
  assert.equal(url.origin + url.pathname, 'https://www.google.com/maps/dir/');
  assert.equal(url.searchParams.get('api'), '1');
  assert.equal(url.searchParams.get('origin'), '38.7148,-9.1405');
  assert.equal(url.searchParams.get('destination'), '38.7163,-9.1316');
  assert.equal(url.searchParams.get('waypoints'), '38.7139,-9.1334|Miradouro da Graça, Lisboa');
  assert.equal(url.searchParams.get('travelmode'), 'walking');
});

test('buildDayDirectionsUrl usa transporte si es largo y exige ≥ 2 paradas', () => {
  const pkg = { metadata: { destination: 'Lisboa' }, chapters: [] };
  const far = { id: 'c', activities: [act('alfama', ALFAMA), act('belem', BELEM), act('lxf', LXF)] };
  const url = new URL(buildDayDirectionsUrl(far, pkg));
  assert.equal(url.searchParams.get('origin'), '38.7139,-9.1334');
  assert.equal(url.searchParams.get('waypoints'), '38.6916,-9.216');
  assert.equal(url.searchParams.get('travelmode'), 'transit');
  assert.equal(buildDayDirectionsUrl({ id: 'c', activities: [act('a', ALFAMA), { id: 'b', title: 'b' }] }, pkg), null);
  assert.equal(buildDayDirectionsUrl({ id: 'chapter-special', kind: 'epilogue', activities: far.activities }, pkg), null);
  assert.equal(dayStops(far, pkg).length, 3);
  // La llegada o el traslado al aeropuerto no forman parte del paseo.
  const withTransfer = { id: 'c', activities: [...far.activities, act('aeropuerto', { lat: 38.7742, lng: -9.1342 }, { category: 'traslado' })] };
  assert.deepEqual(dayStops(withTransfer, pkg).map((stop) => stop.id), ['alfama', 'belem', 'lxf']);
});
