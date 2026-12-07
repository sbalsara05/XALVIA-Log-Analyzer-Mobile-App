/** Future BLE interface; no GATT UUIDs or device behavior are assumed. */

export type ConnectionStatus =
  'disconnected' | 'connecting' | 'connected' | 'transferring' | 'error';

export interface NearbyDevice {
  id: string;
  name?: string;
}

export interface DeviceTransport {
  scan(): Promise<NearbyDevice[]>;
  connect(id: string): Promise<void>;
  disconnect(): Promise<void>;
  listLogs(): Promise<string[]>;
  readLog(
    filename: string,
    onProgress?: (bytesReceived: number, totalBytes?: number) => void,
  ): Promise<Uint8Array>;
}

export class DeviceProtocolUnavailableError extends Error {
  constructor() {
    super('XALVIA BLE log transfer requires firmware GATT documentation');
    this.name = 'DeviceProtocolUnavailableError';
  }
}

/** Explicitly unavailable in production; tests can inject a separate fake implementation. */
export const unavailableDeviceTransport: DeviceTransport = {
  scan: async () => {
    throw new DeviceProtocolUnavailableError();
  },
  connect: async () => {
    throw new DeviceProtocolUnavailableError();
  },
  disconnect: async () => {},
  listLogs: async () => {
    throw new DeviceProtocolUnavailableError();
  },
  readLog: async () => {
    throw new DeviceProtocolUnavailableError();
  },
};
