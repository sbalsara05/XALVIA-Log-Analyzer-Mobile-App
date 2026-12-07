/** Platform adapters: the UI/mobile app owns real iOS/Android file-access implementation. */

export interface LocalBinaryFile {
  name: string;
  uri: string;
  size?: number;
}

export interface BinaryFileStore {
  read(file: LocalBinaryFile): Promise<Uint8Array>;
  write(name: string, bytes: Uint8Array): Promise<LocalBinaryFile>;
  remove(file: LocalBinaryFile): Promise<void>;
}

/** Supply a real Native binary adapter; never implicitly decode log bytes as UTF-8. */
export function toBinaryBody(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'application/octet-stream' });
}
