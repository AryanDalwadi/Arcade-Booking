import type { TaxSettings, TaxSnapshot } from '@arcade/contracts';

export type TaxQuote = {
  payableBeforeTaxPaise: number;
  payablePaise: number;
  snapshot: TaxSnapshot | null;
};

export function quoteTax(payableBeforeTaxPaise: number, settings: TaxSettings | null | undefined, now = new Date()): TaxQuote {
  const before = Math.max(0, Math.round(payableBeforeTaxPaise));
  if (!settings || !taxIsActive(settings, now)) {
    return { payableBeforeTaxPaise: before, payablePaise: before, snapshot: null };
  }
  const intraState = sameState(settings.supplierState, settings.placeOfSupplyState);
  const inclusive = settings.mode === 'INCLUSIVE';
  const taxablePaise = inclusive && settings.gstRateBps > 0
    ? Math.round(before * 10000 / (10000 + settings.gstRateBps))
    : before;
  let cgstPaise = intraState ? component(taxablePaise, settings.cgstRateBps) : 0;
  let sgstPaise = intraState ? component(taxablePaise, settings.sgstRateBps) : 0;
  let igstPaise = intraState ? 0 : component(taxablePaise, settings.igstRateBps);
  let taxPaise = intraState ? cgstPaise + sgstPaise : igstPaise;
  let payablePaise = inclusive ? before : taxablePaise + taxPaise;
  if (inclusive) {
    const drift = payablePaise - (taxablePaise + taxPaise);
    if (drift !== 0) {
      if (intraState) sgstPaise += drift;
      else igstPaise += drift;
      taxPaise += drift;
    }
  }
  return {
    payableBeforeTaxPaise: before,
    payablePaise,
    snapshot: {
      mode: settings.mode,
      gstRateBps: settings.gstRateBps,
      cgstRateBps: settings.cgstRateBps,
      sgstRateBps: settings.sgstRateBps,
      igstRateBps: settings.igstRateBps,
      supplierState: settings.supplierState,
      placeOfSupplyState: settings.placeOfSupplyState,
      intraState,
      taxablePaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      taxPaise,
      payablePaise,
      gatewayFeeBps: settings.gatewayFeeBps,
      gatewayTaxBps: settings.gatewayTaxBps,
    },
  };
}

export function taxIsActive(settings: TaxSettings, now = new Date()): boolean {
  if (!settings.enabled) return false;
  return kolkataDay(now) >= settings.effectiveDate;
}

export function readTaxSnapshot(value: unknown): TaxSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<TaxSnapshot>;
  if (row.mode !== 'EXCLUSIVE' && row.mode !== 'INCLUSIVE') return null;
  if (typeof row.taxablePaise !== 'number' || typeof row.payablePaise !== 'number') return null;
  if (typeof row.cgstPaise !== 'number' || typeof row.sgstPaise !== 'number' || typeof row.igstPaise !== 'number') return null;
  return row as TaxSnapshot;
}

export function refundTaxShare(snapshot: TaxSnapshot, refundPaise: number, bookingPayablePaise: number) {
  const refund = Math.max(0, Math.round(refundPaise));
  const payable = Math.max(0, Math.round(bookingPayablePaise));
  if (payable <= 0 || snapshot.taxPaise === 0 || refund === 0) {
    return { taxablePaise: refund, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, taxPaise: 0 };
  }
  const taxPaise = Math.min(refund, Math.round(refund * snapshot.taxPaise / payable));
  const cgstPaise = snapshot.intraState ? Math.round(refund * snapshot.cgstPaise / payable) : 0;
  const sgstPaise = snapshot.intraState ? taxPaise - cgstPaise : 0;
  const igstPaise = snapshot.intraState ? 0 : taxPaise;
  return {
    taxablePaise: refund - taxPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    taxPaise,
  };
}

export function gatewayFeeEstimate(capturedPaise: number, feeBps: number, taxBps: number) {
  const feePaise = component(Math.max(0, Math.round(capturedPaise)), feeBps);
  const taxPaise = component(feePaise, taxBps);
  return { feePaise, taxPaise, expensePaise: feePaise + taxPaise };
}

function component(taxablePaise: number, rateBps: number): number {
  return Math.round(taxablePaise * rateBps / 10000);
}

function sameState(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function kolkataDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
