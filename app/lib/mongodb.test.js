import assert from 'node:assert/strict';
import test from 'node:test';

test('importar mongodb.js no revienta aunque falte MONGODB_URI (chequeo lazy, no a nivel de módulo)', async () => {
  const previous = process.env.MONGODB_URI;
  delete process.env.MONGODB_URI;
  try {
    const { getDb } = await import(`./mongodb.js?t=${Date.now()}`);
    await assert.rejects(() => getDb(), /Falta la variable de entorno MONGODB_URI/);
  } finally {
    if (previous === undefined) {
      delete process.env.MONGODB_URI;
    } else {
      process.env.MONGODB_URI = previous;
    }
  }
});

test('getSharedMongoClient comparte un único cliente por URI', async () => {
  const { getSharedMongoClient, resetSharedMongoClientForTests } = await import('./mongodb.js');
  resetSharedMongoClientForTests();
  let created = 0;
  const createClient = () => {
    created += 1;
    return { connect: async () => ({ id: created }) };
  };
  try {
    const first = await getSharedMongoClient('mongodb://a', { createClient });
    const second = await getSharedMongoClient('mongodb://a', { createClient });
    assert.equal(first, second);
    assert.equal(created, 1);
  } finally {
    resetSharedMongoClientForTests();
  }
});

test('getSharedMongoClient no cachea una conexión rechazada: la siguiente llamada reintenta', async () => {
  const { getSharedMongoClient, resetSharedMongoClientForTests } = await import('./mongodb.js');
  resetSharedMongoClientForTests();
  let attempts = 0;
  const createClient = () => ({
    connect: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('ECONNREFUSED');
      return { ok: true };
    },
  });
  try {
    await assert.rejects(() => getSharedMongoClient('mongodb://b', { createClient }), /ECONNREFUSED/);
    const client = await getSharedMongoClient('mongodb://b', { createClient });
    assert.deepEqual(client, { ok: true });
    assert.equal(attempts, 2);
  } finally {
    resetSharedMongoClientForTests();
  }
});
