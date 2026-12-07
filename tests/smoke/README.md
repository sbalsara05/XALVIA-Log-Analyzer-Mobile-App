# Smoke tests

These tests run the real service code (`createAuthService`, `createHttpClient`,
`createGateway`, `createCloudService`) against a real backend and Firebase
project. They check that the backend behaves the way the unit tests assume.

They are separate from `npm test`, which uses fakes and needs no network.

## Running

```bash
cp .env.smoke.example .env.smoke   # then fill it in
npm run test:smoke
```

`.env.smoke` is git-ignored. Settings can also come from ordinary environment
variables, for example in CI.

Use a non-production environment and a dedicated test account. Any test whose
settings are missing is skipped, and the skip message names what to set.

| File                | What it covers                                          | Writes data?                          |
| ------------------- | ------------------------------------------------------- | ------------------------------------- |
| `backend.smoke.cjs` | Reachability, auth, profile, listing, download, parsing | No                                    |
| `upload.smoke.cjs`  | Upload, commit, list, then download the same bytes      | Yes, only with `XALVIA_SMOKE_WRITE=1` |

## Adding a test

1. Put it in an existing `*.smoke.cjs` file, or create a new one in this folder.
   A new file needs `after(closeSession)` so the process can exit.
2. Get the signed-in services from `await session()`. It returns `getToken`,
   `request`, `gateway`, `cloud`, `store` and `auth`, and signs in only once
   per file.
3. Declare the settings the test needs with `skip`, so it skips cleanly
   instead of failing:

   ```js
   test(
     'my check',
     {
       ...TIMEOUT,
       skip: skipUnless(needsLogin(), needs('XALVIA_TEST_MAC_ID')),
     },
     async () => {
       const { gateway } = await session();
       // ...
     },
   );
   ```

4. If the test stores or changes anything, put it in `upload.smoke.cjs` (or
   gate it on `config.writeEnabled`) so it never runs by accident.
5. A new setting needs an entry in `.env.smoke.example` and in `config` in
   `setup.cjs`.
