/** Adapted from web_client/src/api/client.ts and admin_gui/src/lib/api.ts. */

export type TokenProvider = (forceRefresh: boolean) => Promise<string | null>;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface HttpClientOptions {
  baseUrl: string;
  getToken: TokenProvider;
  fetchImpl?: typeof fetch;
}

export function createHttpClient({
  baseUrl,
  getToken,
  fetchImpl = fetch,
}: HttpClientOptions) {
  if (!/^https?:\/\//.test(baseUrl)) {
    throw new Error('API base URL must be absolute');
  }
  const root = baseUrl.replace(/\/$/, '');

  return async function request<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    if (!path.startsWith('/')) {
      throw new Error('API path must be relative to configured backend');
    }

    const send = async (forceRefresh: boolean) => {
      const token = await getToken(forceRefresh);
      if (!token) throw new ApiError(401, 'No authenticated Firebase user');

      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      if (typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return fetchImpl(root + path, { ...init, headers });
    };

    let response = await send(false);
    if (response.status === 401) response = await send(true);

    if (!response.ok) {
      const raw = await response.text().catch(() => '');
      let message = raw || `HTTP ${response.status}`;
      let code: string | undefined;
      try {
        const data = JSON.parse(raw);
        if (typeof data.error === 'string') message = data.error;
        if (typeof data.code === 'string') code = data.code;
      } catch {
        /* retain text */
      }
      throw new ApiError(response.status, message, code);
    }

    if (response.status === 204) return undefined as T;

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return (await response.text()) as T;
    }
    return (await response.json()) as T;
  };
}

export type HttpRequest = ReturnType<typeof createHttpClient>;
