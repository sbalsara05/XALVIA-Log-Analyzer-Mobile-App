import type { Gateway } from '../api/gateway';
import type { BinaryFileStore, LocalBinaryFile } from '../storage/binary';
import { toBinaryBody } from '../storage/binary';

export interface CloudDependencies {
  gateway: Gateway;
  store: BinaryFileStore;
  fetchImpl?: typeof fetch;
}

/** A sequential, all-or-nothing commit workflow. It does not commit partial sessions. */
export function createCloudService({
  gateway,
  store,
  fetchImpl = fetch,
}: CloudDependencies) {
  async function getFile(macId: string, filename: string) {
    const url = await gateway.getReadUrl(macId, filename);
    // Signed URL: do not attach a Firebase bearer token.
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`Download failed (${res.status})`);

    const bytes = new Uint8Array(await res.arrayBuffer());
    return store.write(filename, bytes);
  }

  async function upload(
    macId: string,
    files: LocalBinaryFile[],
    onProgress?: (done: number, total: number) => void,
  ) {
    if (files.length === 0) throw new Error('Select at least one file');

    const names = files.map((f) => f.name);
    if (new Set(names).size !== names.length) {
      throw new Error('Duplicate filenames are not allowed');
    }

    const session = await gateway.getUploadUrls(macId, names);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const signedUrl = session.urls[file.name];
      if (!signedUrl) throw new Error(`Missing signed URL for ${file.name}`);

      const bytes = await store.read(file);
      const headers = {
        'Content-Type': 'application/octet-stream',
        ...session.required_headers,
      };
      const result = await fetchImpl(signedUrl, {
        method: 'PUT',
        headers,
        body: toBinaryBody(bytes),
      });
      if (!result.ok) {
        throw new Error(
          `Upload ${file.name} failed (${result.status}); session not committed`,
        );
      }

      onProgress?.(i + 1, files.length);
    }

    return gateway.commit(macId, session.session_id, names);
  }

  async function parseDeviceFile(macId: string, file: LocalBinaryFile) {
    return gateway.parseDeviceLog(macId, toBinaryBody(await store.read(file)));
  }

  async function parseTestFile(macId: string, file: LocalBinaryFile) {
    return gateway.parseTestLog(macId, toBinaryBody(await store.read(file)));
  }

  return {
    listFiles: gateway.listFiles,
    listFileMetadata: gateway.listFileMetadata,
    getFile,
    upload,
    parseDeviceFile,
    parseTestFile,
  };
}
