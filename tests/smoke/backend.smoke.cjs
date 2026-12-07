/** Read-only smoke tests: safe to run any time against a test environment. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const {
  config,
  TIMEOUT,
  needs,
  needsLogin,
  skipUnless,
  localFile,
  session,
  closeSession,
} = require('./setup.cjs');
const { ApiError, createHttpClient } = require('../../.build/index.js');

after(closeSession);

const needsDevice = skipUnless(needsLogin(), needs('XALVIA_TEST_MAC_ID'));

test(
  'backend is reachable',
  { ...TIMEOUT, skip: needs('XALVIA_API_URL') },
  async () => {
    const res = await fetch(`${config.apiUrl.replace(/\/$/, '')}/health`);

    assert.ok(res.status < 500, `GET /health returned ${res.status}`);
  },
);

test(
  'backend rejects an invalid Firebase token with 401',
  { ...TIMEOUT, skip: needs('XALVIA_API_URL') },
  async () => {
    const request = createHttpClient({
      baseUrl: config.apiUrl,
      getToken: async () => 'not-a-real-firebase-token',
    });

    await assert.rejects(
      request('/api/profile'),
      (e) => e instanceof ApiError && e.status === 401,
    );
  },
);

test(
  'test account signs in and gets a Firebase ID token',
  {
    ...TIMEOUT,
    skip: process.env.XALVIA_ID_TOKEN
      ? 'XALVIA_ID_TOKEN is set, so sign-in is not exercised'
      : needsLogin(),
  },
  async () => {
    const { getToken } = await session();

    const token = await getToken(false);

    assert.equal(typeof token, 'string');
    assert.equal(token.split('.').length, 3, 'expected a JWT');
  },
);

test(
  'profile and permissions load for the test account',
  { ...TIMEOUT, skip: needsLogin() },
  async () => {
    const { gateway } = await session();

    assert.ok((await gateway.profile()) != null);
    assert.ok((await gateway.permissions()) != null);
  },
);

test(
  'file listing and metadata match the documented shape',
  { ...TIMEOUT, skip: needsDevice },
  async () => {
    const { gateway } = await session();

    const files = await gateway.listFiles(config.macId);
    const metadata = await gateway.listFileMetadata(config.macId);

    assert.ok(Array.isArray(files));
    assert.ok(files.every((name) => typeof name === 'string'));
    assert.ok(Array.isArray(metadata));
    for (const item of metadata) {
      assert.equal(typeof item.name, 'string');
      assert.equal(typeof item.size, 'number');
      assert.equal(typeof item.updated, 'string');
      assert.equal(typeof item.content_type, 'string');
      assert.ok(
        item.session_id === null || typeof item.session_id === 'string',
      );
      assert.ok(
        item.uploaded_by === null || typeof item.uploaded_by === 'string',
      );
    }
  },
);

test(
  'a cloud file downloads through its signed URL',
  { ...TIMEOUT, skip: needsDevice },
  async (t) => {
    const { gateway, cloud, store } = await session();
    const metadata = await gateway.listFileMetadata(config.macId);
    if (metadata.length === 0) {
      t.skip(`no files stored for ${config.macId}`);
      return;
    }
    const { name, size } = metadata[0];

    const saved = await cloud.getFile(config.macId, name);

    assert.equal(saved.name, name);
    assert.equal(store.saved.get(name).length, size);
  },
);

test(
  'backend parses a sample device log',
  {
    ...TIMEOUT,
    skip: skipUnless(needsDevice, needs('XALVIA_DEVICE_LOG_FILE')),
  },
  async () => {
    const { cloud } = await session();

    const entries = await cloud.parseDeviceFile(
      config.macId,
      localFile(config.deviceLogFile),
    );

    assert.ok(Array.isArray(entries));
    for (const entry of entries) {
      assert.equal(typeof entry.key, 'string');
      assert.equal(typeof entry.val, 'string');
    }
  },
);

test(
  'backend parses a sample test log',
  {
    ...TIMEOUT,
    skip: skipUnless(needsDevice, needs('XALVIA_TEST_LOG_FILE')),
  },
  async () => {
    const { cloud } = await session();

    const result = await cloud.parseTestFile(
      config.macId,
      localFile(config.testLogFile),
    );

    assert.ok(result != null);
  },
);
