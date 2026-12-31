type ApiBody<T> = { success?: boolean; data?: T; message?: string; code?: string };

export type ServiceRequest = {
  method?: 'GET' | 'POST';
  body?: unknown;
  headers?: Record<string, string>;
};

export class ServiceRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function fetchServiceData<T>(
  url: string,
  timeoutMs = 4_000,
  request: ServiceRequest = {},
): Promise<T> {
  const headers = new Headers(request.headers);
  if (request.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const response = await fetch(url, {
    method: request.method ?? 'GET',
    headers,
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await response.json().catch(() => null) as ApiBody<T> | null;
  if (!response.ok || body?.success === false) {
    throw new ServiceRequestError(body?.message || `Request failed for ${url}`, response.status, body?.code);
  }
  return body?.data as T;
}
