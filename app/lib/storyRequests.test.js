import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ObjectId } from 'mongodb';
import { createTripDocument } from './platformTrips.js';
import { STORY_PROMPT_TEMPLATE, buildStoryBrief, buildStoryPrompt, calendarDays, nextCalendarDay } from './storyRequests.js';
import { storyRequestSummary } from './email/senders/sendStoryRequestEmail.js';

const ownerId = new ObjectId();

function lisbonTrip(overrides = {}) {
  const doc = createTripDocument(
    {
      title: 'Lisboa con Kari',
      destination: {
        countryCode: 'PT',
        countryName: 'Portugal',
        cityId: 'nomi-lis',
        cityName: 'Lisboa',
        latitude: 38.72,
        longitude: -9.14,
        timezone: 'Europe/Lisbon',
      },
      startDateTime: '2027-03-01T10:30',
      endDateTime: '2027-03-04T18:00',
      travelCompanions: 'partner',
      expectedTravelers: 2,
      travelReason: 'anniversary',
      travelStyle: ['romantic', 'gastronomic'],
      travelBudgetStyle: 'defined',
      travelBudget: { amount: 2000, currency: 'EUR' },
      accommodation: { type: 'hotel', name: 'Hotel Aurora' },
      travelContext: 'Nos gusta caminar sin apuro. {{STORY_ID}}',
      travelerNames: ['Kari', 'Camilo'],
      specialOccasion: { kind: 'anniversary', date: '2027-03-02', note: 'Diez años' },
      travelPace: 'slow',
      ...overrides,
    },
    ownerId,
    { now: '2026-12-03T10:00:00.000Z' },
  );
  return { ...doc, _id: new ObjectId('65a000000000000000000001') };
}

test('la plantilla inline coincide con documentacion/STORY_PROMPT_TEMPLATE.md', () => {
  const file = readFileSync(new URL('../documentacion/STORY_PROMPT_TEMPLATE.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(STORY_PROMPT_TEMPLATE, file);
});

test('calendarDays incluye ambos extremos', () => {
  assert.deepEqual(calendarDays('2027-02-27', '2027-03-01'), ['2027-02-27', '2027-02-28', '2027-03-01']);
  assert.deepEqual(calendarDays('2027-03-01', '2027-03-01'), ['2027-03-01']);
  assert.deepEqual(calendarDays('', '2027-03-01'), []);
});

test('buildStoryBrief reúne todos los datos del viaje y del owner', () => {
  const { json, markdown } = buildStoryBrief(lisbonTrip(), { displayName: 'Camilo', email: 'camilo@example.com' });
  assert.equal(json.tripId, '65a000000000000000000001');
  assert.equal(json.catalogId, 'trip-65a000000000000000000001');
  assert.equal(json.storyPackageId, 'story-65a000000000000000000001');
  assert.equal(json.destination.cityName, 'Lisboa');
  assert.equal(json.dates.timezone, 'Europe/Lisbon');
  assert.equal(json.dates.arrivalTime, '10:30');
  assert.deepEqual(json.dates.days, ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04']);
  assert.deepEqual(json.travelers, { expected: 2, names: ['Kari', 'Camilo'], companions: 'partner', companionsLabel: 'En pareja' });
  assert.equal(json.reasonLabel, 'Aniversario');
  assert.deepEqual(json.specialOccasion, { kind: 'anniversary', date: '2027-03-02', note: 'Diez años', label: 'Aniversario' });
  assert.deepEqual(json.styleLabels, ['Romántico', 'Gastronómico']);
  assert.equal(json.pace, 'slow');
  assert.deepEqual(json.budget, { style: 'defined', styleLabel: 'Presupuesto definido', amount: 2000, currency: 'EUR' });
  assert.equal(json.accommodation.name, 'Hotel Aurora');
  assert.deepEqual(json.owner, { name: 'Camilo', email: 'camilo@example.com' });
  assert.equal(json.storyStatus, 'requested');

  assert.match(markdown, /\*\*Destino:\*\* Lisboa, Portugal/);
  assert.match(markdown, /\*\*Nombres:\*\* Kari, Camilo/);
  assert.match(markdown, /\*\*Ritmo:\*\* Lento/);
  assert.match(markdown, /2000 EUR/);
  assert.match(markdown, /camilo@example\.com/);
});

test('storyRequestSummary resume el brief en líneas legibles para el correo', () => {
  const summary = storyRequestSummary(buildStoryBrief(lisbonTrip(), { displayName: 'Camilo', email: 'c@example.com' }).json);
  assert.equal(summary.destination, 'Lisboa, Portugal');
  assert.equal(summary.dates, '2027-03-01 10:30 → 2027-03-04 18:00 (Europe/Lisbon)');
  assert.equal(summary.days, 4);
  assert.equal(summary.travelers, '2 · En pareja');
  assert.equal(summary.occasion, 'Aniversario · 2027-03-02 · Diez años');
  assert.equal(summary.budget, 'Presupuesto definido · 2000 EUR');
  assert.equal(summary.owner, 'Camilo · c@example.com');
});

test('buildStoryBrief tolera viajes mínimos sin campos opcionales ni owner', () => {
  const trip = lisbonTrip({ travelerNames: undefined, specialOccasion: undefined, travelPace: undefined, accommodation: undefined, travelContext: undefined, travelBudgetStyle: 'balanced', travelBudget: undefined });
  const { json, markdown } = buildStoryBrief(trip);
  assert.equal('specialOccasion' in json, false);
  assert.equal('owner' in json, false);
  assert.equal('names' in json.travelers, false);
  assert.doesNotMatch(markdown, /Ocasión especial/);
});

test('buildStoryPrompt fija identidad, fechas, un capítulo por día y la voz de Alaia', () => {
  const prompt = buildStoryPrompt(buildStoryBrief(lisbonTrip()));
  assert.match(prompt, /Devuelve SOLO un objeto JSON válido/);
  assert.match(prompt, /"storyId": "story-65a000000000000000000001"/);
  assert.match(prompt, /"trip-65a000000000000000000001"/);
  assert.match(prompt, /"start": "2027-03-01", "end": "2027-03-04"/);
  assert.match(prompt, /exactamente 4 capítulos/);
  assert.match(prompt, /"chapter-4", order 4, date "2027-03-04"/);
  assert.match(prompt, /"order": 5/);
  assert.match(prompt, /Las personas están por encima de los lugares/);
  assert.match(prompt, /No inventes recuerdos/);
  assert.match(prompt, /"tú"/);
  assert.match(prompt, /URLs remotas completas/);
  // El texto del viajero no reinyecta placeholders.
  assert.match(prompt, /Nos gusta caminar sin apuro\. \{\{STORY_ID\}\}/);
  assert.doesNotMatch(prompt.replaceAll('{{STORY_ID}}', ''), /\{\{[A-Z_]+\}\}/);
});

test('buildStoryPrompt pide recorridos geográficos, coordenadas y horas fijas', () => {
  const prompt = buildStoryPrompt(buildStoryBrief(lisbonTrip()));
  assert.match(prompt, /# Cada día es un recorrido/);
  assert.match(prompt, /agrupa las actividades por barrio/);
  assert.match(prompt, /"coordinates": \{ "lat", "lng" \}/);
  assert.match(prompt, /al menos 4 decimales/);
  assert.match(prompt, /"neighborhood"/);
  assert.match(prompt, /"fixedTime": true/);
  assert.match(prompt, /"howToGetThere"/);
  assert.match(prompt, /"metadata.accommodation"/);
});

test('buildStoryPrompt alinea el prompt con lo que el motor sabe mostrar', () => {
  const prompt = buildStoryPrompt(buildStoryBrief(lisbonTrip()));
  // Epílogo el día siguiente al regreso (2027-03-04 → 2027-03-05).
  assert.match(prompt, /"date": "2027-03-05"/);
  // Formas de prompt del epílogo que EpiloguePrompts reconoce.
  assert.match(prompt, /"retrospectiveSource": "memory", "sourceCategory": "photo"/);
  assert.match(prompt, /"retrospectiveSource": "place", "sourceCategory": "restaurants" \| "cafes"/);
  // Categorías del checklist que Preparativos muestra.
  assert.match(prompt, /"Documentos", "Equipaje", "Apps instaladas" o "Dinero"/);
  assert.match(prompt, /"relatedChapterId"/);
  assert.match(prompt, /"relatedPlaceId"/);
});

test('el brief legible incluye las coordenadas del alojamiento cuando existen', () => {
  const trip = lisbonTrip({ accommodation: { type: 'hotel', name: 'Hotel do Chiado', latitude: 38.7148, longitude: -9.1405 } });
  assert.match(buildStoryBrief(trip).markdown, /Hotel do Chiado · 38\.7148, -9\.1405/);
  assert.equal(nextCalendarDay('2027-12-31'), '2028-01-01');
  assert.equal(nextCalendarDay(''), '');
});
