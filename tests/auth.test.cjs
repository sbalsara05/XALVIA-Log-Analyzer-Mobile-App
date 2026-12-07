const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const fb = require('./helpers/firebase-mocks.cjs');
const {
  initializeMobileAuth,
  createAuthService,
} = require('../.build/auth/firebase.js');

const options = { apiKey: 'test-key', projectId: 'demo-project' };
const firebaseError = (code) => Object.assign(new Error(code), { code });

let app;
let auth;
beforeEach(() => {
  ({ app, auth } = fb.resetFirebaseMocks());
});

/** Make signInWithEmailAndPassword fail with MFA and return the given resolver. */
function requireMfa(hints, resolveSignIn) {
  const mfaError = firebaseError('auth/multi-factor-auth-required');
  fb.authModule.signInWithEmailAndPassword = async () => {
    throw mfaError;
  };
  const resolver = {
    hints,
    resolveSignIn: fb.spy('resolveSignIn', resolveSignIn),
  };
  fb.authModule.getMultiFactorResolver = fb.spy(
    'getMultiFactorResolver',
    () => resolver,
  );
  return mfaError;
}

// initializeMobileAuth

test('initializeMobileAuth creates the app and auth with React Native persistence', () => {
  const result = initializeMobileAuth(options);

  assert.equal(result, auth);
  assert.deepEqual(fb.calls.initializeApp, [[options]]);
  assert.equal(fb.calls.getReactNativePersistence[0][0], fb.storage);
  assert.equal(fb.calls.initializeAuth[0][0], app);
  assert.deepEqual(fb.calls.initializeAuth[0][1], {
    persistence: { type: 'react-native-persistence' },
  });
});

test('initializeMobileAuth reuses an app that already exists', () => {
  fb.appModule.getApps = () => [app];

  initializeMobileAuth(options);

  assert.equal(fb.calls.initializeApp, undefined);
  assert.equal(fb.calls.getApp.length, 1);
  assert.equal(fb.calls.initializeAuth[0][0], app);
});

test('initializeMobileAuth returns the existing auth when already initialized', () => {
  fb.authModule.initializeAuth = () => {
    throw firebaseError('auth/already-initialized');
  };

  const result = initializeMobileAuth(options);

  assert.equal(result, auth);
  assert.deepEqual(fb.calls.getAuth, [[app]]);
});

test('initializeMobileAuth rethrows any other initialization error', () => {
  fb.authModule.initializeAuth = () => {
    throw firebaseError('auth/invalid-api-key');
  };

  assert.throws(() => initializeMobileAuth(options), {
    code: 'auth/invalid-api-key',
  });
  assert.equal(fb.calls.getAuth, undefined);
});

// login

test('login returns the signed-in user', async () => {
  const svc = createAuthService(auth);

  const result = await svc.login('a@example.com', 'pw');

  assert.deepEqual(result, { kind: 'signed-in', user: { uid: 'u1' } });
  assert.deepEqual(fb.calls.signInWithEmailAndPassword, [
    [auth, 'a@example.com', 'pw'],
  ]);
});

test('login rethrows non-MFA errors unchanged', async () => {
  const err = firebaseError('auth/wrong-password');
  fb.authModule.signInWithEmailAndPassword = async () => {
    throw err;
  };
  const svc = createAuthService(auth);

  await assert.rejects(svc.login('a@example.com', 'bad'), (e) => e === err);
  assert.equal(fb.calls.getMultiFactorResolver, undefined);
});

test('login returns a TOTP challenge that completes sign-in', async () => {
  const mfaError = requireMfa(
    [
      { factorId: 'phone', uid: 'phone-1' },
      { factorId: 'totp', uid: 'totp-1' },
    ],
    async () => ({ user: { uid: 'u1' } }),
  );
  const svc = createAuthService(auth);

  const challenge = await svc.login('a@example.com', 'pw');

  assert.equal(challenge.kind, 'totp-required');
  assert.equal(fb.calls.getMultiFactorResolver[0][0], auth);
  assert.equal(fb.calls.getMultiFactorResolver[0][1], mfaError);
  assert.equal(fb.calls.resolveSignIn, undefined);

  const user = await challenge.complete('123456');

  assert.deepEqual(user, { uid: 'u1' });
  assert.deepEqual(fb.calls.assertionForSignIn, [['totp-1', '123456']]);
  assert.deepEqual(fb.calls.resolveSignIn, [
    [{ uid: 'totp-1', code: '123456' }],
  ]);
});

test('login fails when MFA is required but no TOTP factor is enrolled', async () => {
  requireMfa([{ factorId: 'phone', uid: 'phone-1' }], async () => {
    throw new Error('should not be called');
  });
  const svc = createAuthService(auth);

  await assert.rejects(
    svc.login('a@example.com', 'pw'),
    /MFA required but no supported TOTP factor was found/,
  );
});

test('TOTP challenge rejects a wrong code with the Firebase error', async () => {
  requireMfa([{ factorId: 'totp', uid: 'totp-1' }], async () => {
    throw firebaseError('auth/invalid-verification-code');
  });
  const svc = createAuthService(auth);

  const challenge = await svc.login('a@example.com', 'pw');

  await assert.rejects(challenge.complete('000000'), {
    code: 'auth/invalid-verification-code',
  });
});

// session helpers

test('getToken returns null when signed out', async () => {
  const svc = createAuthService(auth);

  assert.equal(await svc.getToken(), null);
});

test('getToken passes the refresh flag to Firebase', async () => {
  auth.currentUser = { getIdToken: async (force) => `token-${force}` };
  const svc = createAuthService(auth);

  assert.equal(await svc.getToken(), 'token-false');
  assert.equal(await svc.getToken(true), 'token-true');
});

test('account helpers are safe when signed out', () => {
  const svc = createAuthService(auth);

  assert.equal(svc.currentUser(), null);
  assert.equal(svc.emailVerified(), false);
  assert.equal(svc.mfaEnrolled(), false);
  assert.equal(fb.calls.multiFactor, undefined);
});

test('account helpers read the current user', () => {
  const user = { uid: 'u1', emailVerified: true };
  auth.currentUser = user;
  const svc = createAuthService(auth);

  assert.equal(svc.currentUser(), user);
  assert.equal(svc.emailVerified(), true);
  assert.equal(svc.mfaEnrolled(), false);

  fb.authModule.multiFactor = () => ({ enrolledFactors: [{ uid: 'totp-1' }] });
  assert.equal(svc.mfaEnrolled(), true);
});

test('logout signs out of this auth instance', async () => {
  const svc = createAuthService(auth);

  await svc.logout();

  assert.deepEqual(fb.calls.signOut, [[auth]]);
});

test('onChange subscribes to auth state and returns the unsubscribe function', () => {
  const unsubscribe = () => {};
  fb.authModule.onAuthStateChanged = fb.spy(
    'onAuthStateChanged',
    () => unsubscribe,
  );
  const listener = () => {};
  const svc = createAuthService(auth);

  assert.equal(svc.onChange(listener), unsubscribe);
  assert.deepEqual(fb.calls.onAuthStateChanged, [[auth, listener]]);
});
