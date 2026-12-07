const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createHttpClient, ApiError } = require('../.build/api/http.js');
const { createGateway } = require('../.build/api/gateway.js');
const { createCloudService } = require('../.build/services/cloud.js');

const response = (
  obj,
  status = 200,
  headers = { 'content-type': 'application/json' },
) => new Response(JSON.stringify(obj), { status, headers });

test('HTTP injects bearer token and retries a 401 once with fresh token', async () => {
  let count = 0;
  const refresh = [];

  const request = createHttpClient({
    baseUrl: 'https://api.example',
    getToken: async (force) => {
      refresh.push(force);
      return force ? 'new' : 'old';
    },
    fetchImpl: async (_, init) => {
      count++;
      assert.equal(
        init.headers.get('Authorization'),
        count === 1 ? 'Bearer old' : 'Bearer new',
      );
      return count === 1
        ? response({ error: 'expired' }, 401)
        : response({ ok: true });
    },
  });

  assert.deepEqual(await request('/api/profile'), { ok: true });
  assert.deepEqual(refresh, [false, true]);
});

test('MFA error code is preserved', async () => {
  const request = createHttpClient({
    baseUrl: 'https://api.example',
    getToken: async () => 'token',
    fetchImpl: async () =>
      response({ error: 'MFA required', code: 'mfa_required' }, 403),
  });

  await assert.rejects(
    request('/api/profile'),
    (e) =>
      e instanceof ApiError && e.code === 'mfa_required' && e.status === 403,
  );
});

test('Gateway signed upload request and commit use backend contract', async () => {
  const calls = [];
  const request = async (path, init) => {
    calls.push([path, init]);
    return path.includes('/signed-url/upload')
      ? { session_id: 's', urls: { 'a.hex': 'https://gcs' } }
      : { committed: 'ok' };
  };

  const gw = createGateway(request);
  await gw.getUploadUrls('abc', ['a.hex']);
  await gw.commit('abc', 's', ['a.hex']);

  assert.deepEqual(JSON.parse(calls[0][1].body), {
    mac_id: 'abc',
    files: ['a.hex'],
  });
  assert.deepEqual(JSON.parse(calls[1][1].body), ['a.hex']);
});

test('upload does not commit on failed PUT and uses required signed headers', async () => {
  let committed = 0;
  let seenHeaders;

  const gateway = {
    getUploadUrls: async () => ({
      session_id: 's',
      urls: { 'a.hex': 'https://gcs' },
      required_headers: { 'X-Goog-Meta-Uploaded-By': 'uid' },
    }),
    commit: async () => {
      committed++;
      return { committed: 'ok' };
    },
  };
  const store = { read: async () => new Uint8Array([0, 255, 1]) };
  const svc = createCloudService({
    gateway,
    store,
    fetchImpl: async (_, init) => {
      seenHeaders = init.headers;
      return new Response('', { status: 500 });
    },
  });

  await assert.rejects(
    svc.upload('mac', [{ name: 'a.hex', uri: 'file:///a.hex' }]),
    /not committed/,
  );
  assert.equal(committed, 0);
  assert.equal(seenHeaders['X-Goog-Meta-Uploaded-By'], 'uid');
  assert.equal(seenHeaders['Content-Type'], 'application/octet-stream');
});

test('upload commits after successful uploads', async () => {
  let committed = 0;

  const gateway = {
    getUploadUrls: async () => ({
      session_id: 's',
      urls: { 'a.hex': 'https://gcs' },
    }),
    commit: async (_, __, files) => {
      committed++;
      assert.deepEqual(files, ['a.hex']);
      return { committed: 'ok' };
    },
  };
  const svc = createCloudService({
    gateway,
    store: { read: async () => new Uint8Array([5]) },
    fetchImpl: async () => new Response('', { status: 200 }),
  });

  assert.deepEqual(
    await svc.upload('mac', [{ name: 'a.hex', uri: 'file:///a.hex' }]),
    { committed: 'ok' },
  );
  assert.equal(committed, 1);
});
