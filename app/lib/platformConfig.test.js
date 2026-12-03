import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlatformConfig, readBoolean, getPublicVersionInfo } from './platformConfig.js';

test('buildPlatformConfig centraliza variables sin exponer secretos', () => {
  const config = buildPlatformConfig({
    APP_BASE_URL: 'https://alaia.cl',
    APP_VERSION: '5.0.0',
    RESEND_API_KEY: 'secret',
    EMAIL_FROM: 'Alaia <noreply@alaia.cl>',
    ENABLE_FEEDBACK: 'true',
  });

  assert.equal(config.app.baseUrl, 'https://alaia.cl');
  assert.equal(config.app.version, '5.0.0');
  assert.equal(config.email.resendApiKey, 'secret');
  assert.equal(config.flags.enableFeedback, true);
});

function withSilencedWarn(fn) {
  const original = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    return { result: fn(), warnings };
  } finally {
    console.warn = original;
  }
}

test('readBoolean con valor inválido avisa y usa el default (no tumba la API)', () => {
  const { result, warnings } = withSilencedWarn(() => [
    readBoolean({ ENABLE_FEEDBACK: 'quizas' }, 'ENABLE_FEEDBACK', true),
    readBoolean({ ENABLE_FEEDBACK: 'quizas' }, 'ENABLE_FEEDBACK', false),
  ]);
  assert.deepEqual(result, [true, false]);
  assert.equal(warnings.length, 1, 'avisa una sola vez por variable/valor');
  assert.match(warnings[0], /ENABLE_FEEDBACK/);
});

test('getPublicVersionInfo solo devuelve metadatos seguros', () => {
  assert.deepEqual(
    getPublicVersionInfo({ APP_VERSION: '5.0.0', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_SHA: 'abc' }),
    { appVersion: '5.0.0', environment: 'preview', commitSha: 'abc' }
  );
});

test('ENABLE_WEATHER_PROVIDER queda apagado por defecto y solo acepta booleanos explicitos', () => {
  assert.equal(buildPlatformConfig({ NODE_ENV: 'development' }).flags.enableWeatherProvider, false);
  assert.equal(buildPlatformConfig({ NODE_ENV: 'development', ENABLE_WEATHER_PROVIDER: 'true' }).flags.enableWeatherProvider, true);
  assert.equal(buildPlatformConfig({ NODE_ENV: 'test', ENABLE_WEATHER_PROVIDER: 'false' }).flags.enableWeatherProvider, false);
  const { result } = withSilencedWarn(
    () => buildPlatformConfig({ NODE_ENV: 'production', ENABLE_WEATHER_PROVIDER: 'approved' }).flags.enableWeatherProvider,
  );
  assert.equal(result, false);
});
