import assert from 'node:assert/strict';
import test from 'node:test';

// Con una URI ficticia el backend se considera "configurado", pero ninguna de
// estas pruebas llega a abrir conexión: todas cortan en la validación previa.
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:1/alaia-test';
process.env.CLOUDINARY_CLOUD_NAME ??= 'test';
process.env.CLOUDINARY_API_KEY ??= 'test';
process.env.CLOUDINARY_API_SECRET ??= 'test';

const { default: syncHandler } = await import('./sync.js');
const { default: photoUploadHandler } = await import('./photo-upload.js');
const { default: storyHandler, isAdminPassword } = await import('./story.js');

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    end() {
      return this;
    },
  };
}

const injectionBodies = [
  { storyId: 'story-1', accessToken: { $ne: '' } },
  { storyId: { $gt: '' }, accessToken: 'token' },
  { storyId: ['story-1'], accessToken: 'token' },
];

for (const body of injectionBodies) {
  test(`alaia/sync rechaza storyId/accessToken no-string (${JSON.stringify(body)})`, async () => {
    const res = createResponse();
    await syncHandler({ method: 'POST', headers: {}, body }, res);
    assert.equal(res.statusCode, 400);
  });

  test(`alaia/photo-upload rechaza storyId/accessToken no-string (${JSON.stringify(body)})`, async () => {
    const res = createResponse();
    await photoUploadHandler({ method: 'POST', headers: {}, body: { ...body, image: 'data:image/png;base64,AA' } }, res);
    assert.equal(res.statusCode, 400);
  });
}

test('alaia/story GET rechaza token no-string', async () => {
  const res = createResponse();
  await storyHandler({ method: 'GET', headers: {}, query: { storyId: 's', token: { $ne: '' } } }, res);
  assert.equal(res.statusCode, 400);
});

test('alaia/story POST falla cerrado (503) si falta ALAIA_ADMIN_PASSWORD', async () => {
  const previous = process.env.ALAIA_ADMIN_PASSWORD;
  delete process.env.ALAIA_ADMIN_PASSWORD;
  try {
    const res = createResponse();
    await storyHandler({ method: 'POST', headers: {}, body: { password: '', storyPackage: {} } }, res);
    assert.equal(res.statusCode, 503);
  } finally {
    if (previous !== undefined) process.env.ALAIA_ADMIN_PASSWORD = previous;
  }
});

test('alaia/story POST rechaza contraseña incorrecta (401)', async () => {
  const previous = process.env.ALAIA_ADMIN_PASSWORD;
  process.env.ALAIA_ADMIN_PASSWORD = 'secreto';
  try {
    const res = createResponse();
    await storyHandler({ method: 'POST', headers: {}, body: { password: 'otro', storyPackage: {} } }, res);
    assert.equal(res.statusCode, 401);
  } finally {
    if (previous === undefined) delete process.env.ALAIA_ADMIN_PASSWORD;
    else process.env.ALAIA_ADMIN_PASSWORD = previous;
  }
});

test('isAdminPassword compara en tiempo constante y tolera largos distintos', () => {
  assert.equal(isAdminPassword('secreto', 'secreto'), true);
  assert.equal(isAdminPassword('secret', 'secreto'), false);
  assert.equal(isAdminPassword({ $ne: '' }, 'secreto'), false);
  assert.equal(isAdminPassword('', ''), false);
});
