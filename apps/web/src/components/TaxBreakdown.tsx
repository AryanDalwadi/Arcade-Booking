import type { TaxSnapshot } from '@arcade/contracts';

export function taxPercent(bps?: number | null) {
  if (typeof bps !== 'number' || !Number.isFinite(bps)) return '';
  const percent = bps / 100;
  return `${Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(2)}%`;
}

export function taxRateLabel(name: string, bps?: number | null) {
  const percent = taxPercent(bps);
  return percent ? `${name} ${percent}` : name;
}

export function TaxBreakdown(props: { snapshot?: TaxSnapshot | null; money: (cents: number) => string }) {
  const snapshot = props.snapshot;
  if (!snapshot) return null;
  return (
    <>
      <tr className="border-t border-line">
        <td className="px-3 py-2" colSpan={2}>Taxable amount</td>
        <td className="px-3 py-2 text-right">{props.money(snapshot.taxablePaise)}</td>
      </tr>
      <tr className="border-t border-line">
        <td className="px-3 py-2 text-muted" colSpan={3}>
          GST {taxPercent(snapshot.gstRateBps)} applies to this taxable amount after discounts.
        </td>
      </tr>
      {snapshot.intraState ? (
        <>
          <tr className="border-t border-line">
            <td className="px-3 py-2" colSpan={2}>{taxRateLabel('CGST', snapshot.cgstRateBps)}</td>
            <td className="px-3 py-2 text-right">{props.money(snapshot.cgstPaise)}</td>
          </tr>
          <tr className="border-t border-line">
            <td className="px-3 py-2" colSpan={2}>{taxRateLabel('SGST', snapshot.sgstRateBps)}</td>
            <td className="px-3 py-2 text-right">{props.money(snapshot.sgstPaise)}</td>
          </tr>
        </>
      ) : (
        <tr className="border-t border-line">
          <td className="px-3 py-2" colSpan={2}>{taxRateLabel('IGST', snapshot.igstRateBps)}</td>
          <td className="px-3 py-2 text-right">{props.money(snapshot.igstPaise)}</td>
        </tr>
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
