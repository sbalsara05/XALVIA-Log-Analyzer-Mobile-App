/**
 * Write smoke tests: these store real files in the test environment and cannot
 * be undone through the API. They only run with XALVIA_SMOKE_WRITE=1.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const {
  config,
  TIMEOUT,
  needs,
  needsLogin,
  skipUnless,
  session,
  closeSession,
} = require('./setup.cjs');
const { createCloudService } = require('../../.build/index.js');

after(closeSession);

const needsWrite = skipUnless(
  needsLogin(),
  needs('XALVIA_TEST_MAC_ID'),
  !config.writeEnabled && 'set XALVIA_SMOKE_WRITE=1 to run (writes real data)',
);

test(
  'upload commits a file that then lists and downloads intact',
  { ...TIMEOUT, skip: needsWrite },
  async () => {
    const { gateway } = await session();
    const name = `smoke-${Date.now()}.hex`;
    const bytes = new Uint8Array([0x3a, 0x00, 0xff, 0x10, 0x0d, 0x0a]);
    const downloads = new Map();
    const cloud = createCloudService({
      gateway,
      store: {
        read: async () => bytes,
        write: async (fileName, data) => {
          downloads.set(fileName, data);
          return { name: fileName, uri: `memory://${fileName}` };
        },
        remove: async () => {},
      },
    });
    const progress = [];

    const result = await cloud.upload(
      config.macId,
      [{ name, uri: `memory://${name}` }],
      (done, total) => progress.push([done, total]),
    );

    assert.ok(result.committed, 'commit did not confirm');
    assert.deepEqual(progress, [[1, 1]]);
    assert.ok((await gateway.listFiles(config.macId)).includes(name));

    await cloud.getFile(config.macId, name);
    assert.deepEqual([...downloads.get(name)], [...bytes]);
  },
);
