import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiRoutes } from './apiRoutes.js';

test('apiRoutes registra el endpoint Weather una sola vez', () => {
  const weatherRoutes = apiRoutes.filter((route) => route.path === '/api/context/weather');

  assert.equal(weatherRoutes.length, 1);
  assert.equal(typeof weatherRoutes[0].handler, 'function');
});

test('apiRoutes registra el pipeline de historias (admin + lectura por viaje) una sola vez', () => {
  for (const path of [
    '/api/admin/trips',
    '/api/admin/trips/:tripId/brief',
    '/api/admin/trips/:tripId/story',
    '/api/trips/:tripId/story',
  ]) {
    const routes = apiRoutes.filter((route) => route.path === path);
    assert.equal(routes.length, 1, path);
    assert.equal(typeof routes[0].handler, 'function');
  }
});

test('apiRoutes registra la firma de subida directa por viaje una sola vez', () => {
  const routes = apiRoutes.filter((route) => route.path === '/api/trips/:tripId/media-signature');

  assert.equal(routes.length, 1);
  assert.equal(typeof routes[0].handler, 'function');
});

test('apiRoutes registra semantic memories con tripId una sola vez', () => {
  const routes = apiRoutes.filter((route) => route.path === '/api/trips/:tripId/semantic-memories');

  assert.equal(routes.length, 1);
  assert.equal(typeof routes[0].handler, 'function');
});
