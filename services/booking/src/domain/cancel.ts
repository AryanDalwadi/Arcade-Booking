export const cancellationReasonCodes = ['CHANGE_OF_PLANS', 'BOOKED_BY_MISTAKE', 'FOUND_ANOTHER_TIME', 'OTHER'] as const;

export type CancellationReason = (typeof cancellationReasonCodes)[number];

export function cancellationReasonLabel(code: string): string {
  switch (code) {
    case 'CHANGE_OF_PLANS': return 'Change of plans';
    case 'BOOKED_BY_MISTAKE': return 'Booked by mistake';
    case 'FOUND_ANOTHER_TIME': return 'Found another time';
    default: return 'Other';
  }
}

export function cancellationMessage(status: string, refundCents: number): string {
  if (status === 'REQUESTED') return 'Cancellation requested.';
  if (status === 'REJECTED') return 'Cancellation request rejected.';
  if (refundCents > 0) return 'Cancellation accepted. Refund pending.';
  return 'Cancellation accepted.';
}

export function cancellationKind(status: string): 'unpaid' | 'paid' | 'closed' {
  if (status === 'PENDING_PAYMENT' || status === 'PAYMENT_FAILED') return 'unpaid';
  if (status === 'CONFIRMED') return 'paid';
  return 'closed';
}

export function insideCancellationWindow(startAt: string, now: Date, cutoffHours: number): boolean {
  const start = Date.parse(startAt);
  return Number.isFinite(start) && start - now.getTime() >= cutoffHours * 3_600_000;
}

export function visitHasPassed(startAt: string, now: Date): boolean {
  const start = Date.parse(startAt);
  return Number.isFinite(start) && start <= now.getTime();
}

export type CancellationQuote = {
  closed: boolean;
  feeCents: number;
  refundCents: number;
};

export function quoteCancellation(input: {
  paid: boolean;
  capturedCents: number;
  pendingRefundCents: number;
  feePercent: number;
  insideWindow: boolean;
  staff: boolean;
  overrideCents?: number;
}): CancellationQuote {
  if (!input.paid) return { closed: false, feeCents: 0, refundCents: 0 };
  const captured = Math.max(0, Math.floor(input.capturedCents));
  const pending = Math.max(0, Math.floor(input.pendingRefundCents));
  const net = Math.max(0, captured - pending);
  if (input.overrideCents != null) {
    return { closed: false, feeCents: net - input.overrideCents, refundCents: input.overrideCents };
  }
  if (!input.insideWindow) {
    if (!input.staff) return { closed: true, feeCents: 0, refundCents: 0 };
    return { closed: false, feeCents: net, refundCents: 0 };
  }
  const percent = Math.min(100, Math.max(0, Math.floor(input.feePercent)));
  const feeOnCaptured = Math.floor((captured * percent) / 100);
  const refundCents = Math.max(0, captured - feeOnCaptured - pending);
  return { closed: false, feeCents: net - refundCents, refundCents };
}

export function overrideAllowed(staff: boolean, overrideCents: number | undefined, netCents: number): string | null {
  if (overrideCents == null) return null;
  if (!staff) return 'Only staff can set a refund amount';
  if (!Number.isInteger(overrideCents) || overrideCents < 0 || overrideCents > netCents) {
    return 'The refund must be between zero and the amount still paid';
  }
  return null;
}

export function releasesRedeemedOffer(capturedCents: number, refundCents: number): boolean {
  return capturedCents > 0 && refundCents === capturedCents;
}
