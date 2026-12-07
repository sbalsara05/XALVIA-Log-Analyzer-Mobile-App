const { test } = require('node:test');
const assert = require('node:assert/strict');

const { totp } = require('./helpers/totp.cjs');

// RFC 6238 appendix B: SHA-1 secret "12345678901234567890", last 6 digits.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('smoke-test TOTP helper matches the RFC 6238 test vectors', () => {
  const vectors = [
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ];

  for (const [seconds, expected] of vectors) {
    assert.equal(totp(RFC_SECRET, seconds * 1000), expected);
  }
});

test('smoke-test TOTP helper accepts secrets as authenticator apps show them', () => {
  const spaced = 'gezd gnbv gy3t qojq gezd gnbv gy3t qojq';

  assert.equal(totp(spaced, 59_000), '287082');
  assert.throws(() => totp('not base32!'), /Invalid base32/);
});
