export type LoyaltyPrice = { points: number; discountCents: number; cashCents: number };
export type LoyaltyHold = LoyaltyPrice & { id: string };

export class LoyaltyError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export class LoyaltyClient {
  constructor(private readonly baseUrl: string) {}

  preview(body: Record<string, unknown>) {
    return this.post<LoyaltyPrice>('/v1/internal/preview', body);
  }

  hold(body: Record<string, unknown>) {
    return this.post<LoyaltyHold | null>('/v1/internal/redemptions', body);
  }

  release(id: string) {
    return this.post<unknown>(`/v1/internal/redemptions/${id}/release`, {});
  }

  attach(id: string, body: { bookingId: string; userId: string }) {
    return this.post<unknown>(`/v1/internal/redemptions/${id}/attach`, body);
  }

  reschedule(body: Record<string, unknown>) {
    return this.post<{ released: boolean; earnPoints: number }>('/v1/internal/reschedule', body);
  }

  async profile(userId: string): Promise<{ tierCode: string | null; birthMonth: number | null }> {
    try {
      const response = await fetch(new URL(`/v1/internal/customers/${userId}`, this.baseUrl));
      if (!response.ok) return { tierCode: null, birthMonth: null };
      const payload = await response.json() as { data?: { tierCode?: string | null; birthDate?: string | null } };
      const birth = payload.data?.birthDate ?? null;
      const birthMonth = birth && /^\d{4}-\d{2}-\d{2}/.test(birth) ? Number(birth.slice(5, 7)) : null;
      return { tierCode: payload.data?.tierCode ?? null, birthMonth };
    } catch {
      return { tierCode: null, birthMonth: null };
    }
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(new URL(path, this.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new LoyaltyError(503, 'LOYALTY_UNAVAILABLE', 'Rewards are unavailable right now');
    }
    const payload = await response.json().catch(() => null) as { success?: boolean; message?: string; code?: string; data?: T } | null;
    if (!response.ok || payload?.success === false) {
      throw new LoyaltyError(response.status || 503, payload?.code || 'LOYALTY_UNAVAILABLE', payload?.message || 'Rewards are unavailable right now');
    }
    return payload?.data as T;
  }
}
