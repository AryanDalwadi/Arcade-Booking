import { env } from '../config/env';
import { StaffError } from '../http/app';

export type VenueInfo = {
  id: string;
  name: string;
  timezone: string;
  active: boolean;
};

export type VenueHours = {
  dayOfWeek: number;
  opensAt: string;
  closesAt: string;
  active: boolean;
};

async function catalogGet<T>(path: string): Promise<T> {
  const response = await fetch(`${env.CATALOG_SERVICE_URL}${path}`);
  const body = await response.json().catch(() => null) as { data?: T; message?: string; code?: string } | null;
  if (!response.ok) {
    throw new StaffError(response.status, body?.code ?? 'CATALOG_ERROR', body?.message ?? 'Catalog request failed');
  }
  return body?.data as T;
}

export async function listVenues(): Promise<VenueInfo[]> {
  return catalogGet<VenueInfo[]>('/v1/venues');
}

export async function getVenue(venueId: string): Promise<VenueInfo> {
  return catalogGet<VenueInfo>(`/v1/venues/${venueId}`);
}

export async function getVenueHours(venueId: string): Promise<VenueHours[]> {
  return catalogGet<VenueHours[]>(`/v1/venues/${venueId}/hours`);
}
