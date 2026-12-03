import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdminGeocodeHandler } from './geocode.js';
import { apiRoutes } from '../../lib/apiRoutes.js';

function response() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name] = value; },
  };
}

function handlerWith({ places = [], calls = [], admin = { via: 'token' } } = {}) {
  return createAdminGeocodeHandler({
    applyCors: () => false,
    requireAdmin: async (req, res) => (admin ? admin : (res.status(401).json({ error: 'no' }), null)),
    searchPlaces: async (input) => (calls.push(input), places),
  });
}

test('geocode devuelve las coordenadas del primer resultado (limit 1)', async () => {
  const calls = [];
  const res = response();
  await handlerWith({
    calls,
    places: [{ name: 'Sé de Lisboa', address: 'Largo da Sé, Lisboa', neighborhood: 'Alfama', latitude: 38.7099, longitude: -9.1334 }],
  })({ method: 'GET', query: { q: 'Sé de Lisboa', city: 'Lisboa', country: 'pt' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.result, {
    name: 'Sé de Lisboa',
    address: 'Largo da Sé, Lisboa',
    neighborhood: 'Alfama',
    coordinates: { lat: 38.7099, lng: -9.1334 },
  });
  assert.deepEqual(calls, [{ countryCode: 'PT', cityName: 'Lisboa', query: 'Sé de Lisboa', limit: 1 }]);
});

test('geocode: sin resultados responde result null; valida q y country', async () => {
  const empty = response();
  await handlerWith()({ method: 'GET', query: { q: 'Lugar inexistente' } }, empty);
  assert.deepEqual(empty.body, { result: null });

  const noQuery = response();
  await handlerWith()({ method: 'GET', query: { q: ' ' } }, noQuery);
  assert.equal(noQuery.statusCode, 400);

  const badCountry = response();
  await handlerWith()({ method: 'GET', query: { q: 'Sé', country: 'Portugal' } }, badCountry);
  assert.equal(badCountry.statusCode, 400);

  const post = response();
  await handlerWith()({ method: 'POST', query: {} }, post);
  assert.equal(post.statusCode, 405);
});

test('geocode exige administración y no busca sin permiso', async () => {
  const calls = [];
  const res = response();
  await handlerWith({ calls, admin: null })({ method: 'GET', query: { q: 'Sé de Lisboa' } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('apiRoutes registra /api/admin/geocode una sola vez', () => {
  const routes = apiRoutes.filter((route) => route.path === '/api/admin/geocode');
  assert.equal(routes.length, 1);
  assert.equal(typeof routes[0].handler, 'function');
});
