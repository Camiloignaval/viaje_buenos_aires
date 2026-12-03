// Mitad backend de la prueba de punta a punta (la mitad del motor vive en
// lisboa-2027.story.test.ts): el viaje de ejemplo arma brief y prompt con el
// código real, y la historia que una IA devolvió siguiendo ese prompt pasa el
// contrato del servidor y la compatibilidad con el viaje que exige la publicación.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ObjectId } from 'mongodb';
import { createTripDocument } from '../../../../lib/platformTrips.js';
import { buildStoryBrief, buildStoryPrompt } from '../../../../lib/storyRequests.js';
import { storyTripCompatibilityIssues } from '../../../../routes/admin/trips/[tripId]/story.js';
import { loadStoryPackage } from '../../../story/storyPackage/storyPackage.js';
import { storyRouteWarnings, tripStartPoint } from '../../../story/route/routePlanner.js';
import { LISBOA_2027_TRIP_ID, LISBOA_2027_TRIP_INPUT } from './lisboa-2027.trip.js';

const story = JSON.parse(readFileSync(new URL('./lisboa-2027.story.json', import.meta.url), 'utf8'));

function lisbonTrip() {
  const doc = createTripDocument(LISBOA_2027_TRIP_INPUT, new ObjectId(), { now: '2026-12-03T10:00:00.000Z' });
  return { ...doc, _id: new ObjectId(LISBOA_2027_TRIP_ID) };
}

test('el prompt real del viaje fija la identidad, las fechas y el epílogo que la historia respeta', () => {
  const prompt = buildStoryPrompt(buildStoryBrief(lisbonTrip(), null));
  assert.ok(prompt.includes(`"storyId": "${story.storyId}"`));
  assert.ok(prompt.includes(`"start": "${story.metadata.travelDates.start}", "end": "${story.metadata.travelDates.end}"`));
  assert.ok(prompt.includes(`"date": "${story.specialChapter.date}"`));
  for (const chapter of story.chapters) {
    assert.ok(prompt.includes(`"${chapter.id}", order ${chapter.order}, date "${chapter.date}"`), chapter.id);
  }
  assert.match(prompt, /Cumplimos 5 años/);
  assert.match(prompt, /Nos gusta caminar y los miradores/);
});

test('la historia generada pasa el contrato del servidor y es compatible con el viaje', () => {
  const trip = lisbonTrip();
  assert.doesNotThrow(() => loadStoryPackage(story));
  assert.deepEqual(storyTripCompatibilityIssues(story, trip), []);
  assert.deepEqual(storyRouteWarnings(story, { start: tripStartPoint(trip) }), []);
});
