import type { User } from '@arcade/contracts';
import { env } from '../config/env';

export async function getIdentityUser(id: string): Promise<User | null> {
  const response = await fetch(`${env.IDENTITY_SERVICE_URL.replace(/\/$/, '')}/v1/internal/users/${id}`, {
    headers: { 'x-internal-token': env.INTERNAL_SERVICE_TOKEN },
  });
  if (response.status === 404) return null;
  const body = await response.json().catch(() => null) as { data?: User; message?: string } | null;
  if (!response.ok) {
    throw new Error(body?.message ?? 'Identity request failed');
  }
  return body?.data ?? null;
}
