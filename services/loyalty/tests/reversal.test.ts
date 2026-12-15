import { describe, expect, it } from 'vitest';
import { reversalShare } from '../src/domain/calc';

describe('cancellation refund points', () => {
  it('reverses every earned and redeemed point when the refund covers the cash paid', () => {
    expect(reversalShare(1364, 200, 10_000, 10_000)).toEqual({ earn: 1364, redeem: 200 });
  });

  it('prorates points when a fee leaves a partial refund', () => {
    expect(reversalShare(100, 40, 9_000, 10_000)).toEqual({ earn: 90, redeem: 36 });
  });

  it('reverses nothing when the visit is cancelled without a refund', () => {
    expect(reversalShare(100, 40, 0, 10_000)).toEqual({ earn: 0, redeem: 0 });
  });
});