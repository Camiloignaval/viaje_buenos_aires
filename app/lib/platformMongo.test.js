import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import {
  PLATFORM_COLLECTIONS,
  ensurePlatformIndexes,
  resetPlatformIndexesForTests,
  toObjectId,
} from './platformMongo.js';
import { ValidationError } from './platformErrors.js';

test('toObjectId lanza ValidationError (400) con ids inválidos', () => {
  assert.throws(() => toObjectId({ $ne: null }, 'tripId'), ValidationError);
});

test('ensurePlatformIndexes crea users.email y authCodes.email únicos y trips.members.userId, una vez', async () => {
  resetPlatformIndexesForTests();
  const calls = [];
  const db = {
    collection: (name) => ({
      createIndex: async (key, options) => {
        calls.push({ name, key, options });
        if (name === 'users') throw new Error('E11000 duplicate key');
      },
    }),
  };
  const warnings = [];
  const logger = { warn: (...args) => warnings.push(args) };
  try {
    await ensurePlatformIndexes(db, { logger });
    await ensurePlatformIndexes(db, { logger });

    assert.equal(calls.length, 3);
    assert.deepEqual(
      calls.map(({ name, key, options }) => [name, key, Boolean(options.unique)]),
      [
        ['users', { email: 1 }, true],
        ['authCodes', { email: 1 }, true],
        ['trips', { 'members.userId': 1 }, false],
      ],
    );
    assert.equal(warnings.length, 1, 'un índice fallido solo avisa');
  } finally {
    resetPlatformIndexesForTests();
  }
});

test('PLATFORM_COLLECTIONS expone colecciones de plataforma y Etapa 5', () => {
  assert.deepEqual(PLATFORM_COLLECTIONS, {
    users: 'users',
    trips: 'trips',
    storyPackages: 'storyPackages',
    tripStates: 'tripStates',
    memories: 'memories',
    mediaAssets: 'mediaAssets',
    storyMedia: 'storyMedia',
    authCodes: 'authCodes',
    feedback: 'feedback',
    notificationDeliveries: 'notificationDeliveries',
    tripInvitations: 'tripInvitations',
    contextExchangeRates: 'contextExchangeRates',
    pushSubscriptions: 'pushSubscriptions',
    pushEvents: 'pushEvents',
  });
});

test('toObjectId acepta strings válidos y preserva ObjectId existentes', () => {
  const id = new ObjectId();

  assert.equal(String(toObjectId(String(id))), String(id));
  assert.equal(toObjectId(id), id);
});

test('toObjectId rechaza ids inválidos con nombre de campo', () => {
  assert.throws(() => toObjectId('nope', 'tripId'), /tripId inválido/);
});
