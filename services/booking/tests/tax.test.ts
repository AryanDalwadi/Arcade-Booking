import { describe, expect, it } from 'vitest';
import type { TaxSettings } from '@arcade/contracts';
import { gatewayFeeEstimate, quoteTax, refundTaxShare } from '../src/domain/tax';

const settings: TaxSettings = {
  enabled: true,
  gstRateBps: 1800,
  cgstRateBps: 900,
  sgstRateBps: 900,
  igstRateBps: 1800,
  mode: 'EXCLUSIVE',
  supplierState: 'Gujarat',
  placeOfSupplyState: 'Gujarat',
  effectiveDate: '2026-01-01',
  gatewayFeeBps: 200,
  gatewayTaxBps: 1800,
};

describe('quoteTax', () => {
  it('adds exclusive CGST and SGST on the discounted party price', () => {
    const quote = quoteTax(550000, settings);
    expect(quote.snapshot).toMatchObject({
      taxablePaise: 550000,
      cgstPaise: 49500,
      sgstPaise: 49500,
      igstPaise: 0,
      payablePaise: 649000,
    });
    expect(quote.payablePaise).toBe(649000);
  });

  it('keeps an inclusive price and backs out the taxable value', () => {
    const quote = quoteTax(118000, { ...settings, mode: 'INCLUSIVE' });
    expect(quote.payablePaise).toBe(118000);
    expect(quote.snapshot).toMatchObject({
      taxablePaise: 100000,
      cgstPaise: 9000,
      sgstPaise: 9000,
      payablePaise: 118000,
    });
  });

  it('uses IGST when the test states differ', () => {
    const quote = quoteTax(550000, { ...settings, placeOfSupplyState: 'Maharashtra' });
    expect(quote.snapshot).toMatchObject({
      intraState: false,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 99000,
      payablePaise: 649000,
    });
  });

  it('leaves the payable unchanged when tax is off', () => {
    const quote = quoteTax(550000, { ...settings, enabled: false });
    expect(quote.snapshot).toBeNull();
    expect(quote.payablePaise).toBe(550000);
  });

  it('records a zero tax snapshot when enabled rates are zero', () => {
    const quote = quoteTax(550000, { ...settings, gstRateBps: 0, cgstRateBps: 0, sgstRateBps: 0, igstRateBps: 0 });
    expect(quote.payablePaise).toBe(550000);
    expect(quote.snapshot?.taxPaise).toBe(0);
  });

  it('rounds each intra-state component on its own', () => {
    const quote = quoteTax(1, settings);
    expect(quote.snapshot?.cgstPaise).toBe(0);
    expect(quote.snapshot?.sgstPaise).toBe(0);
    const odd = quoteTax(15, settings);
    expect(odd.snapshot?.cgstPaise).toBe(1);
    expect(odd.snapshot?.sgstPaise).toBe(1);
    expect(odd.payablePaise).toBe(17);
  });

  it('does not apply tax before the effective date', () => {
    const quote = quoteTax(550000, { ...settings, effectiveDate: '2026-12-22' }, new Date('2026-12-21T10:00:00.000Z'));
    expect(quote.snapshot).toBeNull();
  });
});

describe('gateway fee estimate', () => {
  it('estimates 2 percent and GST on that fee for the exclusive example', () => {
    expect(gatewayFeeEstimate(649000, 200, 1800)).toEqual({
      feePaise: 12980,
      taxPaise: 2336,
      expensePaise: 15316,
    });
  });
});

describe('refund tax share', () => {
  it('splits a cash refund with the saved rates', () => {
    const snapshot = quoteTax(550000, settings).snapshot!;
    expect(refundTaxShare(snapshot, 649000, 649000)).toMatchObject({
      taxablePaise: 550000,
      cgstPaise: 49500,
      sgstPaise: 49500,
      taxPaise: 99000,
    });
  });
});
