const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createHttpClient, ApiError } = require('../.build/api/http.js');

const BASE = 'https://api.example';

const json = (obj, status = 200, contentType = 'application/json') =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': contentType },
  });

/** A fetch stub that replays the given responses in order and records each call. */
function fakeFetch(...responses) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const next = responses[calls.length - 1];
    if (!next) throw new Error(`Unexpected fetch #${calls.length}`);
    return next;
  };
  return { fetchImpl, calls };
}

/** A token provider that records each forceRefresh flag it receives. */
function fakeTokens(issue = (force) => (force ? 'new' : 'old')) {
  const requested = [];
  const getToken = async (force) => {
    requested.push(force);
    return issue(force);
  };
  return { getToken, requested };
}

function client(fetchImpl, getToken = async () => 'token') {
  return createHttpClient({ baseUrl: BASE, getToken, fetchImpl });
}

test('rejects a base URL that is not absolute http(s)', () => {
  for (const baseUrl of ['api.example', '/api', 'ftp://api.example']) {
    assert.throws(
      () => createHttpClient({ baseUrl, getToken: async () => 't', fetchImpl }),
      /API base URL must be absolute/,
    );
  }

  function fetchImpl() {
    throw new Error('should not be called');
  }
});

test('joins base URL and path without a double slash', async () => {
  const { fetchImpl, calls } = fakeFetch(json({}));
  const request = createHttpClient({
    baseUrl: `${BASE}/`,
    getToken: async () => 't',
    fetchImpl,
  });

  await request('/api/profile');

  assert.equal(calls[0].url, 'https://api.example/api/profile');
});

test('rejects paths that are not relative to the configured backend', async () => {
  const { fetchImpl, calls } = fakeFetch();
  const request = client(fetchImpl);

  for (const path of ['api/profile', 'https://evil.example/api/profile']) {
    await assert.rejects(request(path), /must be relative/);
  }
  assert.equal(calls.length, 0);
});

test('fails with 401 without calling fetch when no user is signed in', async () => {
  const { fetchImpl, calls } = fakeFetch();
  const request = client(fetchImpl, async () => null);

  await assert.rejects(
    request('/api/profile'),
    (e) => e instanceof ApiError && e.status === 401,
  );
  assert.equal(calls.length, 0);
});

test('HTTP injects bearer token and retries a 401 once with fresh token', async () => {
  const { getToken, requested } = fakeTokens();
  const { fetchImpl, calls } = fakeFetch(
    json({ error: 'expired' }, 401),
    json({ ok: true }),
  );
  const request = client(fetchImpl, getToken);

  assert.deepEqual(await request('/api/profile'), { ok: true });
  assert.deepEqual(requested, [false, true]);
  assert.equal(calls[0].init.headers.get('Authorization'), 'Bearer old');
  assert.equal(calls[1].init.headers.get('Authorization'), 'Bearer new');
});

test('gives up after one refresh when the server still returns 401', async () => {
  const { getToken, requested } = fakeTokens();
  const { fetchImpl, calls } = fakeFetch(
    json({ error: 'expired' }, 401),
    json({ error: 'revoked' }, 401),
  );
  const request = client(fetchImpl, getToken);

  await assert.rejects(
    request('/api/profile'),
    (e) => e instanceof ApiError && e.status === 401 && e.message === 'revoked',
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(requested, [false, true]);
});

test('does not refresh or retry on other error statuses', async () => {
  const { getToken, requested } = fakeTokens();
  const { fetchImpl, calls } = fakeFetch(json({ error: 'forbidden' }, 403));
  const request = client(fetchImpl, getToken);

  await assert.rejects(request('/api/profile'), { status: 403 });
  assert.equal(calls.length, 1);
  assert.deepEqual(requested, [false]);
});

test('MFA error code is preserved', async () => {
  const { fetchImpl } = fakeFetch(
    json({ error: 'MFA required', code: 'mfa_required' }, 403),
  );
  const request = client(fetchImpl);

  await assert.rejects(
    request('/api/profile'),
    (e) =>
      e instanceof ApiError &&
      e.code === 'mfa_required' &&
      e.status === 403 &&
      e.message === 'MFA required',
  );
});

test('uses the raw body as the error message when it is not JSON', async () => {
  const { fetchImpl } = fakeFetch(
    new Response('upstream unavailable', { status: 502 }),
  );
  const request = client(fetchImpl);

  await assert.rejects(request('/api/profile'), {
    status: 502,
    message: 'upstream unavailable',
    code: undefined,
  });
});

test('falls back to the status code when the error body is empty', async () => {
  const { fetchImpl } = fakeFetch(new Response('', { status: 500 }));
  const request = client(fetchImpl);

  await assert.rejects(request('/api/profile'), {
    status: 500,
    message: 'HTTP 500',
  });
});

test('returns undefined for 204 No Content', async () => {
  const { fetchImpl } = fakeFetch(new Response(null, { status: 204 }));
  const request = client(fetchImpl);

  assert.equal(await request('/api/commit', { method: 'POST' }), undefined);
});

test('returns text when the response is not JSON', async () => {
  const { fetchImpl } = fakeFetch(
    new Response('pong', { headers: { 'content-type': 'text/plain' } }),
  );
  const request = client(fetchImpl);

  assert.equal(await request('/health'), 'pong');
});

test('parses JSON when the content type includes a charset', async () => {
  const { fetchImpl } = fakeFetch(
    json({ a: 1 }, 200, 'application/json; charset=utf-8'),
  );
  const request = client(fetchImpl);

  assert.deepEqual(await request('/api/profile'), { a: 1 });
});

test('sets a JSON Content-Type only for string bodies without one', async () => {
  const { fetchImpl, calls } = fakeFetch(json({}), json({}), json({}));
  const request = client(fetchImpl);

  await request('/a', { method: 'POST', body: '{}' });
  await request('/b', {
    method: 'POST',
    body: 'hi',
    headers: { 'Content-Type': 'text/plain' },
  });
  await request('/c', {
    method: 'POST',
    body: new Blob([new Uint8Array([1])]),
  });

  assert.equal(calls[0].init.headers.get('Content-Type'), 'application/json');
  assert.equal(calls[1].init.headers.get('Content-Type'), 'text/plain');
  assert.equal(calls[2].init.headers.get('Content-Type'), null);
});

test('keeps caller options and headers but always sends its own bearer token', async () => {
  const { fetchImpl, calls } = fakeFetch(json({}));
  const request = client(fetchImpl, async () => 'firebase-token');

  await request('/api/files', {
    method: 'DELETE',
    headers: { 'X-Trace': 'abc', Authorization: 'Bearer spoofed' },
  });

  const { init } = calls[0];
  assert.equal(init.method, 'DELETE');
  assert.equal(init.headers.get('X-Trace'), 'abc');
  assert.equal(init.headers.get('Authorization'), 'Bearer firebase-token');
});

test('ApiError is a named Error carrying status and code', () => {
  const err = new ApiError(418, 'teapot', 'brew');

  assert.ok(err instanceof Error);
  assert.equal(err.name, 'ApiError');
  assert.equal(err.message, 'teapot');
  assert.equal(err.status, 418);
  assert.equal(err.code, 'brew');
});
