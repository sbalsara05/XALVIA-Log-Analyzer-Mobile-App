const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createGateway } = require('../.build/api/gateway.js');

/** A request stub that records each call and answers with reply(path, init). */
function recorder(reply = () => ({})) {
  const calls = [];
  const request = async (path, init) => {
    calls.push({ path, init });
    return reply(path, init);
  };
  return { request, calls };
}

const parse = (path) => new URL(path, 'https://base.example');

// Characters that would break or inject into a hand-built query string.
const TRICKY = 'AA:BB cc&mac_id=evil#frag?x=1';

test('account endpoints hit the expected paths', async () => {
  const { request, calls } = recorder();
  const gw = createGateway(request);

  await gw.health();
  await gw.profile();
  await gw.permissions();

  assert.deepEqual(
    calls.map((c) => c.path),
    ['/health', '/api/profile', '/api/me/permissions'],
  );
  assert.ok(calls.every((c) => c.init === undefined));
});

test('listFiles and listFileMetadata encode the MAC ID safely', async () => {
  const { request, calls } = recorder(() => []);
  const gw = createGateway(request);

  await gw.listFiles(TRICKY);
  await gw.listFileMetadata(TRICKY);

  const [files, metadata] = calls.map((c) => parse(c.path));
  assert.equal(files.pathname, '/api/files');
  assert.equal(metadata.pathname, '/api/files/metadata');
  for (const url of [files, metadata]) {
    assert.deepEqual([...url.searchParams.keys()], ['mac_id']);
    assert.equal(url.searchParams.get('mac_id'), TRICKY);
    assert.equal(url.hash, '');
  }
});

test('getReadUrl requests a signed read URL and returns only the URL', async () => {
  const { request, calls } = recorder(() => ({ url: 'https://gcs/signed' }));
  const gw = createGateway(request);

  const url = await gw.getReadUrl(TRICKY, 'logs/a b&c.hex');

  assert.equal(url, 'https://gcs/signed');
  const sent = parse(calls[0].path);
  assert.equal(sent.pathname, '/api/signed-url/read');
  assert.equal(sent.searchParams.get('mac_id'), TRICKY);
  assert.equal(sent.searchParams.get('filename'), 'logs/a b&c.hex');
  assert.equal(sent.searchParams.getAll('mac_id').length, 1);
});

test('Gateway signed upload request and commit use backend contract', async () => {
  const { request, calls } = recorder((path) =>
    path.includes('/signed-url/upload')
      ? { session_id: 's', urls: { 'a.hex': 'https://gcs' } }
      : { committed: 'ok' },
  );
  const gw = createGateway(request);

  const session = await gw.getUploadUrls('abc', ['a.hex']);
  const result = await gw.commit('abc', 's', ['a.hex']);

  assert.equal(session.session_id, 's');
  assert.deepEqual(result, { committed: 'ok' });

  const [upload, commit] = calls;
  assert.equal(upload.path, '/api/signed-url/upload');
  assert.equal(upload.init.method, 'POST');
  assert.deepEqual(JSON.parse(upload.init.body), {
    mac_id: 'abc',
    files: ['a.hex'],
  });

  const commitUrl = parse(commit.path);
  assert.equal(commitUrl.pathname, '/api/commit');
  assert.equal(commitUrl.searchParams.get('mac_id'), 'abc');
  assert.equal(commitUrl.searchParams.get('session_id'), 's');
  assert.equal(commit.init.method, 'POST');
  assert.deepEqual(JSON.parse(commit.init.body), ['a.hex']);
});

test('commit cannot be redirected by a malicious session ID', async () => {
  const { request, calls } = recorder();
  const gw = createGateway(request);

  await gw.commit('real-mac', 's1&mac_id=other-mac', []);

  const url = parse(calls[0].path);
  assert.deepEqual(url.searchParams.getAll('mac_id'), ['real-mac']);
  assert.equal(url.searchParams.get('session_id'), 's1&mac_id=other-mac');
});

test('parse endpoints POST the raw bytes as octet-stream', async () => {
  const { request, calls } = recorder();
  const gw = createGateway(request);
  const data = new Blob([new Uint8Array([0, 255])]);

  await gw.parseDeviceLog(TRICKY, data);
  await gw.parseTestLog(TRICKY, data);

  const expected = ['/api/parse/device-log', '/api/parse/test-log'];
  calls.forEach((call, i) => {
    const url = parse(call.path);
    assert.equal(url.pathname, expected[i]);
    assert.equal(url.searchParams.get('mac_id'), TRICKY);
    assert.equal(call.init.method, 'POST');
    assert.equal(call.init.body, data);
    assert.deepEqual(call.init.headers, {
      'Content-Type': 'application/octet-stream',
    });
  });
});
