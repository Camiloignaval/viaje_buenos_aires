import assert from 'node:assert/strict';
import test from 'node:test';
import { applyCors, isAllowedCorsOrigin } from './cors.js';

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    ended: false,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
}

const PROD = { NODE_ENV: 'production', APP_BASE_URL: 'https://alaia.app/' };
const DEV = { NODE_ENV: 'development', APP_BASE_URL: 'https://alaia.app' };

test('nunca responde Access-Control-Allow-Origin: *', () => {
  const res = createResponse();
  applyCors({ method: 'GET', headers: { origin: 'https://evil.example' } }, res, { env: PROD });
  assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(res.headers.Vary, 'Origin');
});

test('permite solo el origen de APP_BASE_URL en producción', () => {
  assert.equal(isAllowedCorsOrigin('https://alaia.app', PROD), true);
  assert.equal(isAllowedCorsOrigin('http://localhost:5173', PROD), false);
  assert.equal(isAllowedCorsOrigin('https://alaia.app.evil.example', PROD), false);

  const res = createResponse();
  applyCors({ method: 'POST', headers: { origin: 'https://alaia.app' } }, res, { env: PROD });
  assert.equal(res.headers['Access-Control-Allow-Origin'], 'https://alaia.app');
});

test('permite localhost fuera de producción', () => {
  assert.equal(isAllowedCorsOrigin('http://localhost:5173', DEV), true);
  assert.equal(isAllowedCorsOrigin('http://127.0.0.1:3000', DEV), true);
  assert.equal(isAllowedCorsOrigin('http://localhost.evil.example', DEV), false);
});

test('requests same-origin (sin header Origin) siguen pasando al handler', () => {
  const res = createResponse();
  const handled = applyCors({ method: 'POST', headers: {} }, res, { env: PROD });
  assert.equal(handled, false);
  assert.equal(res.statusCode, 200);
});

test('OPTIONS responde 204 y corta el handler', () => {
  const res = createResponse();
  const handled = applyCors({ method: 'OPTIONS', headers: { origin: 'https://alaia.app' } }, res, { env: PROD });
  assert.equal(handled, true);
  assert.equal(res.statusCode, 204);
  assert.equal(res.ended, true);
});
