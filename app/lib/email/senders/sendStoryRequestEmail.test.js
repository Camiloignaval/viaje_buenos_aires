import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlatformConfig } from '../../platformConfig.js';
import { studioUrlFor } from './sendStoryRequestEmail.js';

test('studioUrlFor preselecciona el viaje en Studio solo con la generación con IA activa', () => {
  const off = buildPlatformConfig({});
  const on = buildPlatformConfig({ ENABLE_AI_GENERATION: 'true' });
  assert.equal(studioUrlFor('', 'abc', on), '');
  assert.equal(studioUrlFor('https://alaia.cl/', 'abc', off), 'https://alaia.cl/admin.html');
  assert.equal(studioUrlFor('https://alaia.cl', 'abc', on), 'https://alaia.cl/admin.html?trip=abc');
});
