/**
 * Firebase ships getReactNativePersistence only in its React Native typings,
 * which TypeScript never selects (the package's `types` entry points at the web
 * build). Metro resolves the React Native build at runtime, so declare the
 * export here to match what the bundle actually provides.
 */
import type { Persistence, ReactNativeAsyncStorage } from 'firebase/auth';

declare module 'firebase/auth' {
  export function getReactNativePersistence(
    storage: ReactNativeAsyncStorage,
  ): Persistence;
}
