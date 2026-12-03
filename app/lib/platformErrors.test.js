import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ConflictError,
  ForbiddenError,
  GoneError,
  NotFoundError,
  ValidationError,
  isPlatformConfigurationError,
  platformErrorStatus,
  sendPlatformError,
} from './platformErrors.js';

function captureResponse() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('sendPlatformError: errores de Mongo/programación → 500 genérico en español y log del detalle', () => {
  const logged = [];
  const logger = { error: (...args) => logged.push(args) };
  const mongoError = Object.assign(new Error('E11000 duplicate key error collection: alaia.users'), {
    name: 'MongoServerError',
    code: 11000,
  });

  for (const error of [mongoError, new TypeError("Cannot read properties of undefined (reading 'x')")]) {
    const res = captureResponse();
    sendPlatformError(res, error, { logger });
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.code, 'UNEXPECTED_ERROR');
    assert.doesNotMatch(res.body.error, /E11000|alaia\.users|undefined/);
    assert.match(res.body.error, /error inesperado/);
  }
  assert.equal(logged.length, 2);
});

test('sendPlatformError registra solo los 500 inesperados (camino genérico)', () => {
  const reported = [];
  const options = { logger: { error() {} }, reportServerError: (error) => reported.push(error) };
  const internal = new TypeError('x is undefined');
  sendPlatformError(captureResponse(), internal, options);
  sendPlatformError(captureResponse(), new ValidationError('Email inválido.'), options);
  sendPlatformError(captureResponse(), new Error('Falta MONGODB_URI'), options); // 503 configuración
  sendPlatformError(captureResponse(), new Error('El viaje necesita una ciudad.'), options); // 400 legacy
  assert.deepEqual(reported, [internal]);

  // Un reporter que lanza nunca rompe la respuesta.
  const res = captureResponse();
  sendPlatformError(res, internal, { logger: { error() {} }, reportServerError: () => { throw new Error('x'); } });
  assert.equal(res.statusCode, 500);
});

test('sendPlatformError: JSON mal formado → 400 sin filtrar el parser', () => {
  const res = captureResponse();
  let syntaxError;
  try { JSON.parse('{nope'); } catch (error) { syntaxError = error; }
  sendPlatformError(res, syntaxError, { logger: { error() {} } });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Revisá los datos enviados.');
});

test('sendPlatformError: validaciones (ValidationError o Error plano en español) conservan su 400 y texto', () => {
  const typed = captureResponse();
  sendPlatformError(typed, new ValidationError('Email inválido.'));
  assert.deepEqual([typed.statusCode, typed.body.error], [400, 'Email inválido.']);

  const legacy = captureResponse();
  sendPlatformError(legacy, new Error('El viaje necesita una ciudad.'));
  assert.deepEqual([legacy.statusCode, legacy.body.error], [400, 'El viaje necesita una ciudad.']);
});

test('sendPlatformError: errores de configuración → 503 sin nombrar variables de entorno', () => {
  const res = captureResponse();
  sendPlatformError(res, new Error('Alaia Platform necesita MONGODB_URI configurado.'), { logger: { error() {} } });
  assert.equal(res.statusCode, 503);
  assert.doesNotMatch(res.body.error, /MONGODB_URI/);
});

test('platformErrorStatus clasifica errores de configuración como 503', () => {
  assert.equal(platformErrorStatus(new Error('Alaia Platform necesita MONGODB_URI configurado.')), 503);
  assert.equal(platformErrorStatus(new Error('Alaia no tiene Cloudinary configurado.')), 503);
  assert.equal(platformErrorStatus(new Error('Falta configurar proveedor de email para enviar códigos de acceso.')), 503);
});

test('platformErrorStatus mantiene errores de input como 400', () => {
  assert.equal(isPlatformConfigurationError(new Error('Email inválido.')), false);
  assert.equal(platformErrorStatus(new Error('Email inválido.')), 400);
});

test('los errores tipados de invitaciones mapean a su status HTTP', () => {
  assert.equal(platformErrorStatus(new ForbiddenError()), 403);
  assert.equal(platformErrorStatus(new NotFoundError()), 404);
  assert.equal(platformErrorStatus(new ConflictError()), 409);
  assert.equal(platformErrorStatus(new GoneError()), 410);
});

test('los errores tipados exponen safeMessage y code, no detalles internos', () => {
  const conflict = new ConflictError('Este viaje ya está completo.');
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.code, 'CONFLICT');
  assert.equal(conflict.safeMessage, 'Este viaje ya está completo.');
});
