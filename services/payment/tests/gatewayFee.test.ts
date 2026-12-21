import { describe, expect, it } from 'vitest';
import { feeRatesFromBooking, gatewayFeeEstimate } from '../src/domain/gatewayFee';

describe('gateway fee estimate', () => {
  it('estimates the fee and the GST on that fee from captured cash', () => {
    expect(gatewayFeeEstimate(649000, 200, 1800)).toEqual({ feePaise: 12980, taxPaise: 2336 });
  });

  it('reads the frozen fee rates only when the booking has a tax snapshot', () => {
    expect(feeRatesFromBooking({ amount_cents: 649000 })).toBeNull();
    expect(feeRatesFromBooking({
      tax_snapshot: { gatewayFeeBps: 200, gatewayTaxBps: 1800 },
    })).toEqual({ feeBps: 200, taxBps: 1800 });
  });
});
