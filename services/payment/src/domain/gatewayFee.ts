export function gatewayFeeEstimate(capturedPaise: number, feeBps: number, taxBps: number) {
  const captured = Math.max(0, Math.round(capturedPaise));
  const feePaise = Math.round(captured * feeBps / 10000);
  const taxPaise = Math.round(feePaise * taxBps / 10000);
  return { feePaise, taxPaise };
}

export function feeRatesFromBooking(booking: unknown): { feeBps: number; taxBps: number } | null {
  if (!booking || typeof booking !== 'object') return null;
  const row = booking as { tax_snapshot?: unknown; taxSnapshot?: unknown };
  const snapshot = row.tax_snapshot ?? row.taxSnapshot;
  if (!snapshot || typeof snapshot !== 'object') return null;
  const tax = snapshot as { gatewayFeeBps?: unknown; gatewayTaxBps?: unknown };
  if (typeof tax.gatewayFeeBps !== 'number' || typeof tax.gatewayTaxBps !== 'number') return null;
  return { feeBps: tax.gatewayFeeBps, taxBps: tax.gatewayTaxBps };
}
