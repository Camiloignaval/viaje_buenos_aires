import assert from 'node:assert/strict';
import test from 'node:test';
import { StudioApiError } from './studioApi.js';
import { describeDraft, getTripDraft, requestDraftGeneration, runDraftGeneration } from './studioAi.js';

const noSleep = () => Promise.resolve();

test('describeDraft resume cada estado en español', () => {
  assert.match(describeDraft(null), /Todavía no hay/);
  assert.match(describeDraft({ status: 'generating', phase: 'initial' }, { elapsedMs: 65_000 }), /Generando.*1 min 05 s/);
  assert.match(describeDraft({ status: 'generating', phase: 'repair' }), /Corrigiendo/);
  assert.match(describeDraft({ status: 'ready' }), /Borrador listo/);
  assert.equal(describeDraft({ status: 'failed', error: 'Se cortó.' }), 'Se cortó.');
});

test('requestDraftGeneration y getTripDraft llaman a las rutas admin con el token', async () => {
  const calls = [];
  const fetchImpl = async (path, init) => {
    calls.push({ path, init });
    return { ok: true, json: async () => ({ draft: null }) };
  };
  await requestDraftGeneration('abc', 'repair', { token: 't', fetchImpl });
  await getTripDraft('abc', { token: 't', fetchImpl });
  assert.equal(calls[0].path, '/api/admin/trips/abc/generate');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { step: 'repair' });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer t');
  assert.equal(calls[1].path, '/api/admin/trips/abc/draft');
});

test('runDraftGeneration sigue el progreso por polling hasta ready', async () => {
  const states = [
    { draft: { status: 'failed', createdAt: 'old', updatedAt: 'old' } }, // borrador previo
    { draft: { status: 'failed', createdAt: 'old', updatedAt: 'old' } }, // aún no se creó el nuevo
    { draft: { status: 'generating', phase: 'initial', createdAt: 'new', updatedAt: 'n1' } },
    { draft: { status: 'ready', storyPackage: { storyId: 's' }, createdAt: 'new', updatedAt: 'n2' } },
  ];
  const updates = [];
  const final = await runDraftGeneration({
    tripId: 'abc',
    generate: () => new Promise(() => {}), // la función sigue corriendo: el cliente no la espera
    fetchDraft: async () => states.shift(),
    onUpdate: (draft) => updates.push(draft.status),
    sleep: noSleep,
  });
  assert.equal(final.status, 'ready');
  assert.deepEqual(updates, ['generating', 'ready']);
});

test('runDraftGeneration dispara la reparación cuando el servidor la deja pendiente', async () => {
  const steps = [];
  const generate = async (tripId, step) => {
    steps.push(step);
    return step === 'start'
      ? { next: 'repair', draft: { status: 'generating', phase: 'repair-pending' } }
      : { next: null, draft: { status: 'ready', storyPackage: {} } };
  };
  const final = await runDraftGeneration({
    tripId: 'abc',
    generate,
    fetchDraft: async () => ({ draft: null }),
    sleep: noSleep,
  });
  assert.deepEqual(steps, ['start', 'repair']);
  assert.equal(final.status, 'ready');
});

test('runDraftGeneration propaga 503 (IA desactivada) como error definitivo', async () => {
  await assert.rejects(
    runDraftGeneration({
      tripId: 'abc',
      generate: async () => { throw new StudioApiError('La generación con IA está desactivada.', 503); },
      fetchDraft: async () => ({ draft: null }),
      sleep: noSleep,
    }),
    /desactivada/,
  );
});

test('runDraftGeneration se engancha a una generación ya en curso (409)', async () => {
  const states = [
    { draft: { status: 'generating', createdAt: 'a', updatedAt: 'a' } },
    { draft: { status: 'generating', createdAt: 'a', updatedAt: 'a' } },
    { draft: { status: 'failed', issues: ['x'], createdAt: 'a', updatedAt: 'b' } },
  ];
  const final = await runDraftGeneration({
    tripId: 'abc',
    generate: async () => { throw new StudioApiError('Ya hay una generación en curso para este viaje.', 409); },
    fetchDraft: async () => states.shift(),
    sleep: noSleep,
  });
  assert.equal(final.status, 'failed');
  assert.deepEqual(final.issues, ['x']);
});

test('runDraftGeneration tolera un 504 de la función y deja que el polling decida', async () => {
  const states = [
    { draft: null },
    { draft: { status: 'failed', error: 'La generación no terminó dentro del límite', createdAt: 'n', updatedAt: 'n' } },
  ];
  const final = await runDraftGeneration({
    tripId: 'abc',
    generate: async () => { throw new StudioApiError('Error 504', 504); },
    fetchDraft: async () => states.shift(),
    sleep: noSleep,
  });
  assert.match(final.error, /límite/);
});
