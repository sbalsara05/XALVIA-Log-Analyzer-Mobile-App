const { test } = require('node:test');
const assert = require('node:assert/strict');

const { toBinaryBody } = require('../.build/storage/binary.js');

const bytesOf = async (blob) => [...new Uint8Array(await blob.arrayBuffer())];

test('toBinaryBody preserves every byte value as octet-stream', async () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);

  const blob = toBinaryBody(all);

  assert.equal(blob.type, 'application/octet-stream');
  assert.equal(blob.size, 256);
  assert.deepEqual(await bytesOf(blob), [...all]);
});

test('toBinaryBody sends only the bytes of a subarray view', async () => {
  const buffer = new Uint8Array([9, 9, 1, 2, 3, 9]);

  const blob = toBinaryBody(buffer.subarray(2, 5));

  assert.deepEqual(await bytesOf(blob), [1, 2, 3]);
});

test('toBinaryBody snapshots the bytes so later changes do not leak in', async () => {
  const bytes = new Uint8Array([1, 2, 3]);

  const blob = toBinaryBody(bytes);
  bytes.fill(0);

  assert.deepEqual(await bytesOf(blob), [1, 2, 3]);
});

test('toBinaryBody handles an empty file', async () => {
  const blob = toBinaryBody(new Uint8Array());

  assert.equal(blob.size, 0);
});
