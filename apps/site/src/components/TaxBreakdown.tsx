import type { TaxSnapshot } from '@arcade/contracts';
import { formatMoney } from '../money';

export function taxPercent(bps?: number | null) {
  if (typeof bps !== 'number' || !Number.isFinite(bps)) return '';
  const percent = bps / 100;
  return `${Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(2)}%`;
}

export function taxRateLabel(name: string, bps?: number | null) {
  const percent = taxPercent(bps);
  return percent ? `${name} ${percent}` : name;
}

export function TaxBreakdown(props: { snapshot?: TaxSnapshot | null; currency: string }) {
  const snapshot = props.snapshot;
  if (!snapshot) return null;
  return (
    <>
      <div className="flex justify-between gap-3">
        <span>Taxable amount</span>
        <span>{formatMoney(snapshot.taxablePaise, props.currency)}</span>
      </div>
      <p className="text-xs text-muted">
        GST {taxPercent(snapshot.gstRateBps)} applies to this taxable amount after discounts.
      </p>
      {snapshot.intraState ? (
        <>
          <div className="flex justify-between gap-3">
            <span>{taxRateLabel('CGST', snapshot.cgstRateBps)}</span>
            <span>{formatMoney(snapshot.cgstPaise, props.currency)}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span>{taxRateLabel('SGST', snapshot.sgstRateBps)}</span>
            <span>{formatMoney(snapshot.sgstPaise, props.currency)}</span>
          </div>
        </>
      ) : (
        <div className="flex justify-between gap-3">
          <span>{taxRateLabel('IGST', snapshot.igstRateBps)}</span>
          <span>{formatMoney(snapshot.igstPaise, props.currency)}</span>
        </div>
      )}
    </>
  );
}

export function readTaxSnapshot(value: unknown): TaxSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<TaxSnapshot>;
  if (typeof row.taxablePaise !== 'number' || typeof row.payablePaise !== 'number') return null;
  return row as TaxSnapshot;
}
