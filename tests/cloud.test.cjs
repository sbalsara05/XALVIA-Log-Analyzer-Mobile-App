const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createCloudService } = require('../.build/services/cloud.js');

/** A gateway stub: every call is recorded, and each upload file gets a signed URL. */
function fakeGateway(overrides = {}) {
  const calls = {
    getReadUrl: [],
    getUploadUrls: [],
    commit: [],
    parseDeviceLog: [],
    parseTestLog: [],
  };
  const gateway = {
    listFiles: async () => ['a.hex'],
    listFileMetadata: async () => [],
    getReadUrl: async (...args) => {
      calls.getReadUrl.push(args);
      return 'https://gcs/read';
    },
    getUploadUrls: async (...args) => {
      calls.getUploadUrls.push(args);
      const urls = Object.fromEntries(
        args[1].map((name) => [name, `https://gcs/${name}`]),
      );
      return { session_id: 's1', urls };
    },
    commit: async (...args) => {
      calls.commit.push(args);
      return { committed: 'ok' };
    },
    parseDeviceLog: async (...args) => {
      calls.parseDeviceLog.push(args);
      return [{ key: 'k', val: 'v' }];
    },
    parseTestLog: async (...args) => {
      calls.parseTestLog.push(args);
      return { parsed: true };
    },
    ...overrides,
  };
  return { gateway, calls };
}

/** An in-memory BinaryFileStore that records reads and writes. */
function fakeStore(contents = {}) {
  const reads = [];
  const writes = [];
  return {
    reads,
    writes,
    read: async (file) => {
      reads.push(file.name);
      return contents[file.name] ?? new Uint8Array([1, 2, 3]);
    },
    write: async (name, bytes) => {
      writes.push({ name, bytes });
      return { name, uri: `file:///${name}`, size: bytes.length };
    },
    remove: async () => {},
  };
}

/** A fetch stub: respond(url, init, callIndex) decides the Response. */
function fakeFetch(respond = () => new Response('', { status: 200 })) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return respond(url, init, calls.length - 1);
  };
  return { fetchImpl, calls };
}

const file = (name) => ({ name, uri: `file:///${name}` });
const bytesOf = async (blob) => [...new Uint8Array(await blob.arrayBuffer())];
const hasAuthorization = (headers) =>
  Object.keys(headers).some((k) => k.toLowerCase() === 'authorization');

test('getFile downloads without a bearer token and stores the exact bytes', async () => {
  const { gateway, calls } = fakeGateway();
  const store = fakeStore();
  const { fetchImpl, calls: fetches } = fakeFetch(
    () => new Response(new Uint8Array([0, 255, 7])),
  );
  const svc = createCloudService({ gateway, store, fetchImpl });

  const saved = await svc.getFile('mac', 'a.hex');

  assert.deepEqual(calls.getReadUrl, [['mac', 'a.hex']]);
  assert.equal(fetches[0].url, 'https://gcs/read');
  assert.equal(fetches[0].init, undefined);
  assert.equal(store.writes[0].name, 'a.hex');
  assert.ok(store.writes[0].bytes instanceof Uint8Array);
  assert.deepEqual([...store.writes[0].bytes], [0, 255, 7]);
  assert.deepEqual(saved, { name: 'a.hex', uri: 'file:///a.hex', size: 3 });
});

test('getFile fails and stores nothing when the download fails', async () => {
  const { gateway } = fakeGateway();
  const store = fakeStore();
  const { fetchImpl } = fakeFetch(() => new Response('', { status: 403 }));
  const svc = createCloudService({ gateway, store, fetchImpl });

  await assert.rejects(svc.getFile('mac', 'a.hex'), /Download failed \(403\)/);
  assert.equal(store.writes.length, 0);
});

test('upload rejects an empty file list before requesting URLs', async () => {
  const { gateway, calls } = fakeGateway();
  const svc = createCloudService({ gateway, store: fakeStore() });

  await assert.rejects(svc.upload('mac', []), /Select at least one file/);
  assert.equal(calls.getUploadUrls.length, 0);
});

test('upload rejects duplicate filenames before requesting URLs', async () => {
  const { gateway, calls } = fakeGateway();
  const svc = createCloudService({ gateway, store: fakeStore() });

  await assert.rejects(
    svc.upload('mac', [file('a.hex'), file('b.hex'), file('a.hex')]),
    /Duplicate filenames/,
  );
  assert.equal(calls.getUploadUrls.length, 0);
});

test('upload PUTs each file in order, reports progress, then commits once', async () => {
  const events = [];
  const { gateway, calls } = fakeGateway({
    commit: async (...args) => {
      events.push('commit');
      calls.commit.push(args);
      return { committed: 'ok' };
    },
  });
  const store = fakeStore({
    'a.hex': new Uint8Array([1]),
    'b.hex': new Uint8Array([0, 255]),
    'c.hex': new Uint8Array([]),
  });
  const { fetchImpl, calls: puts } = fakeFetch((url) => {
    events.push(`put ${url}`);
    return new Response('', { status: 200 });
  });
  const svc = createCloudService({ gateway, store, fetchImpl });
  const names = ['a.hex', 'b.hex', 'c.hex'];

  const result = await svc.upload('mac', names.map(file), (done, total) =>
    events.push(`progress ${done}/${total}`),
  );

  assert.deepEqual(result, { committed: 'ok' });
  assert.deepEqual(calls.getUploadUrls, [['mac', names]]);
  assert.deepEqual(events, [
    'put https://gcs/a.hex',
    'progress 1/3',
    'put https://gcs/b.hex',
    'progress 2/3',
    'put https://gcs/c.hex',
    'progress 3/3',
    'commit',
  ]);
  assert.deepEqual(calls.commit, [['mac', 's1', names]]);

  for (const { init } of puts) {
    assert.equal(init.method, 'PUT');
    assert.equal(init.headers['Content-Type'], 'application/octet-stream');
    assert.equal(hasAuthorization(init.headers), false);
  }
  assert.deepEqual(await bytesOf(puts[0].init.body), [1]);
  assert.deepEqual(await bytesOf(puts[1].init.body), [0, 255]);
  assert.deepEqual(await bytesOf(puts[2].init.body), []);
});

test('upload stops at the first failed file and does not commit', async () => {
  const { gateway, calls } = fakeGateway();
  const store = fakeStore();
  const { fetchImpl, calls: puts } = fakeFetch(
    (url, init, i) => new Response('', { status: i === 1 ? 500 : 200 }),
  );
  const progress = [];
  const svc = createCloudService({ gateway, store, fetchImpl });

  await assert.rejects(
    svc.upload(
      'mac',
      [file('a.hex'), file('b.hex'), file('c.hex')],
      (done, total) => progress.push([done, total]),
    ),
    /Upload b\.hex failed \(500\); session not committed/,
  );

  assert.equal(puts.length, 2);
  assert.deepEqual(store.reads, ['a.hex', 'b.hex']);
  assert.deepEqual(progress, [[1, 3]]);
  assert.equal(calls.commit.length, 0);
});

test('upload does not commit when a PUT throws a network error', async () => {
  const { gateway, calls } = fakeGateway();
  const svc = createCloudService({
    gateway,
    store: fakeStore(),
    fetchImpl: async () => {
      throw new TypeError('Network request failed');
    },
  });

  await assert.rejects(
    svc.upload('mac', [file('a.hex')]),
    /Network request failed/,
  );
  assert.equal(calls.commit.length, 0);
});

test('upload fails without committing when a signed URL is missing', async () => {
  const { gateway, calls } = fakeGateway({
    getUploadUrls: async () => ({
      session_id: 's1',
      urls: { 'a.hex': 'https://gcs/a.hex' },
    }),
  });
  const { fetchImpl, calls: puts } = fakeFetch();
  const svc = createCloudService({ gateway, store: fakeStore(), fetchImpl });

  await assert.rejects(
    svc.upload('mac', [file('a.hex'), file('b.hex')]),
    /Missing signed URL for b\.hex/,
  );
  assert.equal(puts.length, 1);
  assert.equal(calls.commit.length, 0);
});

test('upload does not commit on failed PUT and uses required signed headers', async () => {
  const { gateway, calls } = fakeGateway({
    getUploadUrls: async () => ({
      session_id: 's',
      urls: { 'a.hex': 'https://gcs' },
      required_headers: { 'X-Goog-Meta-Uploaded-By': 'uid' },
    }),
  });
  const { fetchImpl, calls: puts } = fakeFetch(
    () => new Response('', { status: 500 }),
  );
  const svc = createCloudService({ gateway, store: fakeStore(), fetchImpl });

  await assert.rejects(svc.upload('mac', [file('a.hex')]), /not committed/);
  assert.equal(calls.commit.length, 0);
  assert.equal(puts[0].init.headers['X-Goog-Meta-Uploaded-By'], 'uid');
  assert.equal(
    puts[0].init.headers['Content-Type'],
    'application/octet-stream',
  );
});

test('signed headers from the server take precedence over defaults', async () => {
  const required = {
    'Content-Type': 'application/x-xalvia-log',
    'X-Goog-Meta-Uploaded-By': 'uid',
  };
  const { gateway } = fakeGateway({
    getUploadUrls: async () => ({
      session_id: 's',
      urls: { 'a.hex': 'https://gcs' },
      required_headers: required,
    }),
  });
  const { fetchImpl, calls: puts } = fakeFetch();
  const svc = createCloudService({ gateway, store: fakeStore(), fetchImpl });

  await svc.upload('mac', [file('a.hex')]);

  assert.deepEqual(puts[0].init.headers, required);
});

test('parseDeviceFile and parseTestFile send the stored bytes to the backend', async () => {
  const { gateway, calls } = fakeGateway();
  const store = fakeStore({ 'd.bin': new Uint8Array([0, 128, 255]) });
  const svc = createCloudService({ gateway, store });

  const device = await svc.parseDeviceFile('mac', file('d.bin'));
  const testLog = await svc.parseTestFile('mac', file('d.bin'));

  assert.deepEqual(device, [{ key: 'k', val: 'v' }]);
  assert.deepEqual(testLog, { parsed: true });
  for (const [[mac, blob]] of [calls.parseDeviceLog, calls.parseTestLog]) {
    assert.equal(mac, 'mac');
    assert.equal(blob.type, 'application/octet-stream');
    assert.deepEqual(await bytesOf(blob), [0, 128, 255]);
  }
});

test('file listing is passed straight through to the gateway', () => {
  const { gateway } = fakeGateway();
  const svc = createCloudService({ gateway, store: fakeStore() });

  assert.equal(svc.listFiles, gateway.listFiles);
  assert.equal(svc.listFileMetadata, gateway.listFileMetadata);
});
