import { slotAvailabilitySchema } from '@arcade/contracts';

export interface SlotAvailability {
  available(machineId: string, startAt: string, durationMinutes: number): Promise<boolean>;
  session?(bookingId: string, action: 'check-in' | 'complete', auth: { subject: string; roles: string }): Promise<void>;
}

export class InventoryClient implements SlotAvailability {
  constructor(private readonly baseUrl: string) {}

  async available(machineId: string, startAt: string, durationMinutes: number): Promise<boolean> {
    const url = new URL('/v1/availability', this.baseUrl);
    url.searchParams.set('machineId', machineId);
    url.searchParams.set('startAt', startAt);
    url.searchParams.set('durationMinutes', String(durationMinutes));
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
}
