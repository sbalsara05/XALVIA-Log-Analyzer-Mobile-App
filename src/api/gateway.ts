/** Adapted from web_client/src/api/gateway.ts. Contract cross-checked against Go routes/files.go. */

import type { HttpRequest } from './http';

const qs = (p: Record<string, string>) => new URLSearchParams(p).toString();

export interface UploadSession {
  session_id: string;
  urls: Record<string, string>;
  required_headers?: Record<string, string>;
}

export interface DeviceLogEntry {
  key: string;
  val: string;
}

export interface CloudFileMetadata {
  name: string;
  size: number;
  updated: string;
  content_type: string;
  session_id: string | null;
  uploaded_by: string | null;
}

export function createGateway(request: HttpRequest) {
  return {
    health: () => request<unknown>('/health'),
    profile: () => request<unknown>('/api/profile'),
    permissions: () => request<unknown>('/api/me/permissions'),

    listFiles: (macId: string) =>
      request<string[]>(`/api/files?${qs({ mac_id: macId })}`),

    listFileMetadata: (macId: string) =>
      request<CloudFileMetadata[]>(
        `/api/files/metadata?${qs({ mac_id: macId })}`,
      ),

    getReadUrl: async (macId: string, filename: string) =>
      (
        await request<{ url: string }>(
          `/api/signed-url/read?${qs({ mac_id: macId, filename })}`,
        )
      ).url,

    getUploadUrls: (macId: string, filenames: string[]) =>
      request<UploadSession>('/api/signed-url/upload', {
        method: 'POST',
        body: JSON.stringify({ mac_id: macId, files: filenames }),
      }),

    commit: (macId: string, sessionId: string, files: string[]) =>
      request<{ committed: string }>(
        `/api/commit?${qs({ mac_id: macId, session_id: sessionId })}`,
        { method: 'POST', body: JSON.stringify(files) },
      ),

    parseDeviceLog: (macId: string, data: BodyInit) =>
      request<DeviceLogEntry[]>(
        `/api/parse/device-log?${qs({ mac_id: macId })}`,
        {
          method: 'POST',
          body: data,
          headers: { 'Content-Type': 'application/octet-stream' },
        },
      ),

    parseTestLog: (macId: string, data: BodyInit) =>
      request<unknown>(`/api/parse/test-log?${qs({ mac_id: macId })}`, {
        method: 'POST',
        body: data,
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
  };
}

export type Gateway = ReturnType<typeof createGateway>;
