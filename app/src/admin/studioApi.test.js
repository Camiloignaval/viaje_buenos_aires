import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StudioApiError, adminRequest, publishTripStory, tripOptionLabel } from './studioApi.js';

function fakeFetch(status, payload, calls) {
  return async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => payload };
  };
}

test('adminRequest envía el Bearer y credenciales de sesión', async () => {
  const calls = [];
  const result = await adminRequest('/api/admin/trips', { token: 'tok', fetchImpl: fakeFetch(200, { trips: [] }, calls) });
  assert.deepEqual(result, { trips: [] });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(calls[0].init.credentials, 'include');
});

test('adminRequest sin token no envía Authorization', async () => {
  const calls = [];
  await adminRequest('/api/admin/trips', { fetchImpl: fakeFetch(200, {}, calls) });
  assert.equal('Authorization' in calls[0].init.headers, false);
});

test('publishTripStory hace POST y propaga los issues del validador', async () => {
  const calls = [];
  await assert.rejects(
    publishTripStory('abc', { storyId: 'x' }, { token: 't', fetchImpl: fakeFetch(422, { error: 'No cumple', issues: ['falta baseCopy'] }, calls) }),
    (error) => error instanceof StudioApiError && error.status === 422 && error.issues[0] === 'falta baseCopy',
  );
  assert.equal(calls[0].url, '/api/admin/trips/abc/story');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { storyPackage: { storyId: 'x' } });
});

test('tripOptionLabel resume título, destino y fechas', () => {
  assert.equal(
    tripOptionLabel({ id: '1', title: 'Lisboa', destination: 'Lisboa, Portugal', startDateTime: '2027-03-01T10:00', endDateTime: '2027-03-02T18:00' }),
    'Lisboa — Lisboa, Portugal · 2027-03-01 → 2027-03-02',
  );
});
