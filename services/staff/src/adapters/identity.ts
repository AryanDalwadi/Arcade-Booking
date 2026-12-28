import type { User } from '@arcade/contracts';
import { env } from '../config/env';
import { StaffError } from '../http/app';

async function identityFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${env.IDENTITY_SERVICE_URL}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'x-internal-token': env.INTERNAL_SERVICE_TOKEN,
      ...init.headers,
    },
  });
  const body = await response.json().catch(() => null) as { data?: T; message?: string; code?: string; reused?: boolean } | null;
  if (!response.ok) {
    throw new StaffError(response.status, body?.code ?? 'IDENTITY_ERROR', body?.message ?? 'Identity request failed');
  }
  return (body?.data ?? body) as T;
}

export async function listStaffUsers(): Promise<User[]> {
  return identityFetch<User[]>('/v1/internal/staff-users');
}

export async function listAdminUsers(): Promise<User[]> {
  return identityFetch<User[]>('/v1/internal/admin-users');
}

export async function setStaffCode(id: string, staffCode: string): Promise<User> {
  return identityFetch<User>(`/v1/internal/users/${id}/staff-code`, {
    method: 'PATCH',
    body: JSON.stringify({ staffCode }),
  });
}

export async function getIdentityUser(id: string): Promise<User> {
  return identityFetch<User>(`/v1/internal/users/${id}`);
}

export async function createStaffLogin(input: {
  email: string;
  password: string;
  displayName: string;
  groupId?: string;
  active?: boolean;
}): Promise<User> {
  return identityFetch<User>('/v1/internal/staff-logins', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateIdentityUser(id: string, patch: { displayName?: string; active?: boolean }): Promise<User> {
  return identityFetch<User>(`/v1/internal/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export type StaffAccess = {
  admin: boolean;
  active: boolean;
  modules: string[];
  menus: Array<{
    url: string;
    canAll: boolean;
    canAdd: boolean;
    canDelete: boolean;
    canEdit: boolean;
    canDetails: boolean;
  }>;
};

export async function getStaffAccess(id: string): Promise<StaffAccess> {
  return identityFetch<StaffAccess>(`/v1/internal/users/${id}/staff-access`);
}
