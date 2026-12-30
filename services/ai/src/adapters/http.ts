type ApiBody<T> = { success?: boolean; data?: T; message?: string };

export async function fetchServiceData<T>(url: string, timeoutMs = 4_000): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const body = await response.json().catch(() => null) as ApiBody<T> | null;
  if (!response.ok || body?.success === false) {
    throw new Error(body?.message || `Request failed for ${url}`);
  }
  return body?.data as T;
}
