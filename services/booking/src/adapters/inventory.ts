import { slotAvailabilitySchema } from '@arcade/contracts';

export interface SlotAvailability {
  available(machineId: string, startAt: string, durationMinutes: number, excludeBookingId?: string): Promise<boolean>;
  session?(bookingId: string, action: 'check-in' | 'complete', auth: { subject: string; roles: string }): Promise<void>;
  holdReschedule?(input: { holdId: string; machineId: string; startAt: string; durationMinutes: number; holdExpiresAt: string; excludeBookingId: string }): Promise<void>;
  commitReschedule?(holdId: string, bookingId: string): Promise<void>;
  releaseReschedule?(holdId: string): Promise<void>;
  releaseReservation?(bookingId: string): Promise<void>;
}

export class InventoryClient implements SlotAvailability {
  constructor(private readonly baseUrl: string) {}

  async available(machineId: string, startAt: string, durationMinutes: number, excludeBookingId?: string): Promise<boolean> {
    const url = new URL('/v1/availability', this.baseUrl);
    url.searchParams.set('machineId', machineId);
    url.searchParams.set('startAt', startAt);
    url.searchParams.set('durationMinutes', String(durationMinutes));
    if (excludeBookingId) url.searchParams.set('excludeBookingId', excludeBookingId);
    const response = await fetch(url, { signal: AbortSignal.timeout(3_000) });
    const body = await response.json().catch(() => null) as { success?: boolean; data?: unknown } | null;
    if (!response.ok || !body?.success) {
      throw new Error(`Inventory could not check slot availability (${response.status})`);
    }
    return slotAvailabilitySchema.parse(body.data).available;
  }

  async session(bookingId: string, action: 'check-in' | 'complete', auth: { subject: string; roles: string }): Promise<void> {
    const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/reservations/${bookingId}/${action}`, {
      method: 'POST',
      headers: {
        'x-auth-subject': auth.subject,
        'x-auth-roles': auth.roles,
      },
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok && response.status !== 404) {
      throw new Error(`Inventory could not ${action} (${response.status})`);
    }
  }

  holdReschedule(input: { holdId: string; machineId: string; startAt: string; durationMinutes: number; holdExpiresAt: string; excludeBookingId: string }) {
    return this.post('/v1/reschedule-holds', input);
  }

  commitReschedule(holdId: string, bookingId: string) {
    return this.post(`/v1/reschedule-holds/${holdId}/commit`, { bookingId });
  }

  releaseReschedule(holdId: string) {
    return this.post(`/v1/reschedule-holds/${holdId}/release`, {});
  }

  releaseReservation(bookingId: string) {
    return this.post(`/v1/reservations/${bookingId}/release`, {});
  }

  private async post(path: string, body: unknown) {
    const response = await fetch(new URL(path, this.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-auth-subject': 'booking', 'x-auth-roles': 'ADMIN' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { message?: string; code?: string } | null;
      const error = new Error(payload?.message || `Inventory could not update the slot (${response.status})`);
      (error as Error & { status?: number; code?: string }).status = response.status;
      (error as Error & { code?: string }).code = payload?.code;
      throw error;
    }
  }
}
