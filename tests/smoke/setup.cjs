/**
 * Shared setup for smoke tests against a real (non-production) backend.
 * Configuration comes from environment variables or .env.smoke; see
 * tests/smoke/README.md. Tests skip themselves when a setting is missing.
 */
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const { initializeApp, deleteApp } = require('firebase/app');
const { getAuth } = require('firebase/auth');

const {
  createHttpClient,
  createGateway,
  createCloudService,
  createAuthService,
} = require('../../.build/index.js');
const { totp } = require('../helpers/totp.cjs');

const env = process.env;

const config = {
  apiUrl: env.XALVIA_API_URL,
  macId: env.XALVIA_TEST_MAC_ID,
  deviceLogFile: env.XALVIA_DEVICE_LOG_FILE,
  testLogFile: env.XALVIA_TEST_LOG_FILE,
  writeEnabled: env.XALVIA_SMOKE_WRITE === '1',
};

/** Per-test timeout: real network calls, but never hang the run. */
const TIMEOUT = { timeout: 30_000 };

/** A skip reason naming the missing settings, or false when all are set. */
function needs(...names) {
  const missing = names.filter((name) => !env[name]);
  return missing.length > 0 ? `set ${missing.join(', ')} to run` : false;
}

/** Skip reason for tests that need a signed-in user. */
function needsLogin() {
  if (env.XALVIA_ID_TOKEN) return needs('XALVIA_API_URL');
  return needs(
    'XALVIA_API_URL',
    'XALVIA_FIREBASE_API_KEY',
    'XALVIA_TEST_EMAIL',
    'XALVIA_TEST_PASSWORD',
  );
}

/** Combine skip reasons: the first non-false one wins. */
const skipUnless = (...reasons) => reasons.find(Boolean) || false;

/** BinaryFileStore for Node: reads local paths, keeps downloads in memory. */
function nodeFileStore() {
  const saved = new Map();
  return {
    saved,
    read: async (file) => new Uint8Array(await readFile(file.uri)),
    write: async (name, bytes) => {
      saved.set(name, bytes);
      return { name, uri: `memory://${name}`, size: bytes.length };
    },
    remove: async (file) => {
      saved.delete(file.name);
    },
  };
}

/** A LocalBinaryFile pointing at a file on disk. */
const localFile = (filePath) => ({
  name: path.basename(filePath),
  uri: path.resolve(filePath),
});

let firebaseApp;
let sessionPromise;

/**
 * Sign in once per test file and return the real service stack:
 * { getToken, request, gateway, cloud, store, auth }.
 */
function session() {
  sessionPromise ??= signIn();
  return sessionPromise;
}

async function signIn() {
  if (env.XALVIA_ID_TOKEN) {
    const token = env.XALVIA_ID_TOKEN;
    return buildServices(async () => token, null);
  }

  firebaseApp = initializeApp(
    {
      apiKey: env.XALVIA_FIREBASE_API_KEY,
      authDomain: env.XALVIA_FIREBASE_AUTH_DOMAIN,
      projectId: env.XALVIA_FIREBASE_PROJECT_ID,
    },
    'xalvia-smoke',
  );
  const auth = createAuthService(getAuth(firebaseApp));

  const result = await auth.login(
    env.XALVIA_TEST_EMAIL,
    env.XALVIA_TEST_PASSWORD,
  );
  if (result.kind === 'totp-required') {
    const code = env.XALVIA_TEST_TOTP_SECRET
      ? totp(env.XALVIA_TEST_TOTP_SECRET)
      : env.XALVIA_TEST_TOTP_CODE;
    if (!code) {
      throw new Error(
        'The test account requires TOTP: set XALVIA_TEST_TOTP_SECRET ' +
          '(or a fresh XALVIA_TEST_TOTP_CODE)',
      );
    }
    await result.complete(code);
  }

  return buildServices(auth.getToken, auth);
}

function buildServices(getToken, auth) {
  const request = createHttpClient({ baseUrl: config.apiUrl, getToken });
  const gateway = createGateway(request);
  const store = nodeFileStore();
  const cloud = createCloudService({ gateway, store });
  return { getToken, request, gateway, cloud, store, auth };
}

/** Sign out and release Firebase so the test process can exit. */
async function closeSession() {
  if (!sessionPromise) return;
  const current = await sessionPromise.catch(() => null);
  await current?.auth?.logout();
  if (firebaseApp) await deleteApp(firebaseApp);
}

module.exports = {
  config,
  TIMEOUT,
  needs,
  needsLogin,
  skipUnless,
  localFile,
  session,
  closeSession,
};
