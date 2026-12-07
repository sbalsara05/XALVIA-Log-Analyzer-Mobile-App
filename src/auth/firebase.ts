/** Adapted from web_client/src/firebase.ts and admin_gui MFA flow. UI independent. */

import {
  initializeApp,
  getApps,
  getApp,
  type FirebaseOptions,
} from 'firebase/app';
import {
  initializeAuth,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  getMultiFactorResolver,
  TotpMultiFactorGenerator,
  multiFactor,
  type Auth,
  type User,
  type MultiFactorResolver,
} from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
// React Native Firebase Auth persistence is exposed by the react-native auth entrypoint.
// Verified types/build still required in the consuming React Native bundler.
import { getReactNativePersistence } from 'firebase/auth';

export function initializeMobileAuth(options: FirebaseOptions): Auth {
  const app = getApps().length ? getApp() : initializeApp(options);
  try {
    return initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch (err) {
    if ((err as { code?: string }).code === 'auth/already-initialized') {
      return getAuth(app);
    }
    throw err;
  }
}

export interface MFAChallenge {
  kind: 'totp-required';
  complete: (code: string) => Promise<User>;
}

export type LoginResult = { kind: 'signed-in'; user: User } | MFAChallenge;

export function createAuthService(auth: Auth) {
  return {
    onChange: (fn: (user: User | null) => void) => onAuthStateChanged(auth, fn),
    currentUser: () => auth.currentUser,
    getToken: async (forceRefresh = false) =>
      auth.currentUser ? auth.currentUser.getIdToken(forceRefresh) : null,
    logout: () => signOut(auth),
    emailVerified: () => auth.currentUser?.emailVerified ?? false,
    mfaEnrolled: () =>
      auth.currentUser
        ? multiFactor(auth.currentUser).enrolledFactors.length > 0
        : false,

    async login(email: string, password: string): Promise<LoginResult> {
      try {
        const credential = await signInWithEmailAndPassword(
          auth,
          email,
          password,
        );
        return { kind: 'signed-in', user: credential.user };
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code !== 'auth/multi-factor-auth-required') throw error;

        const resolver: MultiFactorResolver = getMultiFactorResolver(
          auth,
          error as Parameters<typeof getMultiFactorResolver>[1],
        );
        const hint = resolver.hints.find(
          (x) => x.factorId === TotpMultiFactorGenerator.FACTOR_ID,
        );
        if (!hint) {
          throw new Error(
            'MFA required but no supported TOTP factor was found',
          );
        }

        return {
          kind: 'totp-required',
          complete: async (code: string) => {
            const assertion = TotpMultiFactorGenerator.assertionForSignIn(
              hint.uid,
              code,
            );
            const credential = await resolver.resolveSignIn(assertion);
            return credential.user;
          },
        };
      }
    },
  };
}
