const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  unavailableDeviceTransport: transport,
  DeviceProtocolUnavailableError,
} = require('../.build/device/transport.js');

test('every BLE operation fails with DeviceProtocolUnavailableError', async () => {
  const attempts = {
    scan: () => transport.scan(),
    connect: () => transport.connect('device-1'),
    listLogs: () => transport.listLogs(),
    readLog: () => transport.readLog('a.hex', () => {}),
  };

  for (const [name, attempt] of Object.entries(attempts)) {
    await assert.rejects(
      attempt(),
      (e) =>
        e instanceof DeviceProtocolUnavailableError &&
        e.name === 'DeviceProtocolUnavailableError' &&
        /firmware GATT documentation/.test(e.message),
      `${name} should be unavailable`,
    );
  }
});

test('disconnect is a safe no-op', async () => {
  assert.equal(await transport.disconnect(), undefined);
});
