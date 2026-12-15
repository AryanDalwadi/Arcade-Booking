import { describe, expect, it } from 'vitest';
import {
  cancellationKind,
  cancellationMessage,
  insideCancellationWindow,
  visitHasPassed,
  overrideAllowed,
  quoteCancellation,
  releasesRedeemedOffer,
} from '../src/domain/cancel';

const paid = {
  paid: true,
  capturedCents: 10_000,
  pendingRefundCents: 0,
  feePercent: 0,
  insideWindow: true,
  staff: false,
};

describe('cancellation policy', () => {
  it('ends an unpaid visit without a refund', () => {
    expect(cancellationKind('PENDING_PAYMENT')).toBe('unpaid');
    expect(cancellationKind('PAYMENT_FAILED')).toBe('unpaid');
    expect(cancellationKind('EXPIRED')).toBe('closed');
    expect(cancellationKind('COMPLETED')).toBe('closed');
    expect(quoteCancellation({ ...paid, paid: false, capturedCents: 5_000 })).toEqual({
      closed: false,
      feeCents: 0,
      refundCents: 0,
    });
  });

  it('refunds the full captured cash inside the window when the fee is zero', () => {
    const quote = quoteCancellation(paid);
    expect(quote).toEqual({ closed: false, feeCents: 0, refundCents: 10_000 });
    expect(releasesRedeemedOffer(10_000, quote.refundCents)).toBe(true);
    expect(cancellationMessage('APPLIED', quote.refundCents)).toBe('Cancellation accepted. Refund pending.');
  });

  it('keeps the coupon when a fee leaves a partial refund', () => {
    const quote = quoteCancellation({ ...paid, feePercent: 10 });
    expect(quote).toEqual({ closed: false, feeCents: 1_000, refundCents: 9_000 });
    expect(releasesRedeemedOffer(10_000, quote.refundCents)).toBe(false);
  });

  it('includes a reschedule difference and subtracts a refund that is already pending', () => {
    const quote = quoteCancellation({
      ...paid,
      capturedCents: 12_000,
      pendingRefundCents: 2_000,
      feePercent: 10,
    });
    expect(quote).toEqual({ closed: false, feeCents: 1_200, refundCents: 8_800 });
    expect(releasesRedeemedOffer(12_000, quote.refundCents)).toBe(false);
  });

  it('closes customer cancel after the deadline and lets staff cancel with no refund', () => {
    expect(quoteCancellation({ ...paid, insideWindow: false }).closed).toBe(true);
    expect(quoteCancellation({ ...paid, insideWindow: false, staff: true })).toEqual({
      closed: false,
      feeCents: 10_000,
      refundCents: 0,
    });
    expect(cancellationMessage('APPLIED', 0)).toBe('Cancellation accepted.');
  });

  it('lets staff override up to the cash still paid', () => {
    expect(overrideAllowed(true, 4_000, 10_000)).toBeNull();
    expect(overrideAllowed(true, 10_001, 10_000)).toMatch(/amount still paid/);
    expect(overrideAllowed(false, 100, 10_000)).toMatch(/staff/);
    expect(quoteCancellation({ ...paid, insideWindow: false, staff: true, overrideCents: 1_500 }).refundCents).toBe(1_500);
  });

  it('treats a visit as passed once its start time is reached', () => {
    const start = '2026-12-18T05:30:00.000Z';
    expect(visitHasPassed(start, new Date('2026-12-18T05:29:59.000Z'))).toBe(false);
    expect(visitHasPassed(start, new Date('2026-12-18T05:30:00.000Z'))).toBe(true);
  });

  it('treats zero hours as open until the visit starts', () => {
    const start = '2026-12-18T05:30:00.000Z';
    expect(insideCancellationWindow(start, new Date('2026-12-18T05:30:00.000Z'), 0)).toBe(true);
    expect(insideCancellationWindow(start, new Date('2026-12-18T05:30:00.001Z'), 0)).toBe(false);
    expect(insideCancellationWindow(start, new Date('2026-12-17T05:30:00.000Z'), 24)).toBe(true);
    expect(insideCancellationWindow(start, new Date('2026-12-17T05:30:00.001Z'), 24)).toBe(false);
  });

  it('does not create a second message while a request is waiting', () => {
    expect(cancellationMessage('REQUESTED', 10_000)).toBe('Cancellation requested.');
    expect(cancellationMessage('REJECTED', 0)).toBe('Cancellation request rejected.');
  });
});
