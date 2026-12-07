const { test } = require('node:test');
const assert = require('node:assert/strict');

require('./helpers/firebase-mocks.cjs');
const api = require('../.build/index.js');

test('the package entry point exposes the full public API', () => {
  const expected = [
    'ApiError',
    'createHttpClient',
    'createGateway',
    'initializeMobileAuth',
    'createAuthService',
    'createCloudService',
    'toBinaryBody',
    'DeviceProtocolUnavailableError',
    'unavailableDeviceTransport',
  ];

  for (const name of expected) {
    assert.ok(api[name], `missing export: ${name}`);
  }
});
