import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureTripSyncIndexes, resetTripSyncIndexesForTests, TRIP_LEGACY_UNIQUE_INDEX } from './platformSync.js';

function fakeCollection(calls, { fail = false } = {}) {
  return {
    async createIndex(key, options) {
      calls.push({ key, options });
      if (fail) throw new Error('IndexOptionsConflict');
      return options?.name ?? 'idx';
    },
  };
}

test('ensureTripSyncIndexes crea el índice único parcial con nombre explícito, una sola vez por proceso', async () => {
  resetTripSyncIndexesForTests();
  const calls = [];
  const collections = { tripStates: fakeCollection(calls), memories: fakeCollection(calls) };

  await ensureTripSyncIndexes(collections);
  await ensureTripSyncIndexes(collections);

  assert.equal(calls.length, 2);
  const memoriesIndex = calls.find((call) => call.options?.name === 'trip_legacy_unique_partial');
  assert.deepEqual(memoriesIndex.key, { tripId: 1, legacyId: 1 });
  assert.equal(memoriesIndex.options.unique, true);
  assert.deepEqual(memoriesIndex.options.partialFilterExpression, {
    tripId: { $exists: true },
    legacyId: { $exists: true },
  });
  assert.equal(TRIP_LEGACY_UNIQUE_INDEX.options.name, 'trip_legacy_unique_partial');
});

test('ensureTripSyncIndexes es best-effort: si Mongo rechaza el índice solo avisa', async () => {
  resetTripSyncIndexesForTests();
  const warnings = [];
  const calls = [];
  await ensureTripSyncIndexes(
    { tripStates: fakeCollection(calls), memories: fakeCollection(calls, { fail: true }) },
    { logger: { warn: (...args) => warnings.push(args) } },
  );
  assert.equal(warnings.length, 1);
  resetTripSyncIndexesForTests();
});
