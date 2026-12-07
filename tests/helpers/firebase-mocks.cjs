/**
 * Replaces the Firebase and AsyncStorage modules with in-memory fakes.
 * Require this before requiring anything that imports firebase. Each test file
 * runs in its own process, so the module hook does not leak between files.
 */
const Module = require('node:module');

const appModule = {};
const authModule = {};
const storage = {
  getItem: async () => null,
  setItem: async () => {},
  removeItem: async () => {},
};
const storageModule = { __esModule: true, default: storage };

/** Every spied call, by name: calls.signOut = [[auth], ...]. */
const calls = {};

function spy(name, impl) {
  return (...args) => {
    (calls[name] ??= []).push(args);
    return impl(...args);
  };
}

/** Restore default fakes and clear recorded calls. Returns fresh app/auth objects. */
function resetFirebaseMocks() {
  for (const key of Object.keys(calls)) delete calls[key];

  const app = { name: '[DEFAULT]' };
  const auth = { currentUser: null };

  Object.assign(appModule, {
    getApps: spy('getApps', () => []),
    getApp: spy('getApp', () => app),
    initializeApp: spy('initializeApp', () => app),
  });

  Object.assign(authModule, {
    initializeAuth: spy('initializeAuth', () => auth),
    getAuth: spy('getAuth', () => auth),
    getReactNativePersistence: spy('getReactNativePersistence', () => ({
      type: 'react-native-persistence',
    })),
    signInWithEmailAndPassword: spy('signInWithEmailAndPassword', async () => ({
      user: { uid: 'u1' },
    })),
    signOut: spy('signOut', async () => {}),
    onAuthStateChanged: spy('onAuthStateChanged', () => () => {}),
    getMultiFactorResolver: spy('getMultiFactorResolver', () => {
      throw new Error('getMultiFactorResolver not configured for this test');
    }),
    multiFactor: spy('multiFactor', () => ({ enrolledFactors: [] })),
    TotpMultiFactorGenerator: {
      FACTOR_ID: 'totp',
      assertionForSignIn: spy('assertionForSignIn', (uid, code) => ({
        uid,
        code,
      })),
    },
  });

  return { app, auth };
}

const fakes = {
  'firebase/app': appModule,
  'firebase/auth': authModule,
  '@react-native-async-storage/async-storage': storageModule,
};

const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (Object.hasOwn(fakes, request)) return fakes[request];
  return originalLoad.call(this, request, ...rest);
};

resetFirebaseMocks();

module.exports = {
  appModule,
  authModule,
  storage,
  calls,
  spy,
  resetFirebaseMocks,
};
