const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request(endpoint: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  const token = localStorage.getItem('token');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers,
    signal: AbortSignal.any([
      AbortSignal.timeout(options.method === 'POST' ? 40_000 : 12_000),
      ...(options.signal ? [options.signal] : []),
    ]),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiError(data?.error || `Request failed (${response.status}).`, response.status);
  }
  return response;
}

const api = {
  get: async <T>(endpoint: string, signal?: AbortSignal): Promise<{ data: T }> => ({
    data: await (await request(endpoint, { signal })).json(),
  }),
  post: async <T>(endpoint: string, body?: unknown): Promise<{ data: T }> => ({
    data: await (await request(endpoint, { method: 'POST', body: JSON.stringify(body) })).json(),
  }),
  patch: async <T>(endpoint: string, body: unknown): Promise<{ data: T }> => ({
    data: await (await request(endpoint, { method: 'PATCH', body: JSON.stringify(body) })).json(),
  }),
  postBlob: async (endpoint: string, body: unknown) =>
    (await request(endpoint, { method: 'POST', body: JSON.stringify(body) })).blob(),
};

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

export default api;
