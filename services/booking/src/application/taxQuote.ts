import type { PartyCatalog } from '../adapters/catalog';
import { quoteTax, readTaxSnapshot, type TaxQuote } from '../domain/tax';
import type { TaxSnapshot } from '@arcade/contracts';

export class TaxUnavailable extends Error {
  readonly status = 503;
  readonly code = 'TAX_UNAVAILABLE';
  constructor() {
    super('Tax settings are unavailable right now');
  }
}

export async function quoteBookingTax(parties: PartyCatalog | undefined, payableBeforeTaxPaise: number): Promise<TaxQuote> {
  if (!parties || typeof parties.taxSettings !== 'function') {
    return quoteTax(payableBeforeTaxPaise, null);
  }
  try {
    return quoteTax(payableBeforeTaxPaise, await parties.taxSettings());
  } catch {
    throw new TaxUnavailable();
  }
}

export function taxWrite(snapshot: TaxSnapshot | null) {
  return {
    snapshotJson: snapshot ? JSON.stringify(snapshot) : null,
    taxableCents: snapshot?.taxablePaise ?? null,
    cgstCents: snapshot?.cgstPaise ?? null,
    sgstCents: snapshot?.sgstPaise ?? null,
    igstCents: snapshot?.igstPaise ?? null,
  };
}

export function taxFields(snapshot: TaxSnapshot | null, payableBeforeTaxPaise: number) {
  return {
    payableBeforeTaxCents: payableBeforeTaxPaise,
    taxSnapshot: snapshot,
    taxableCents: snapshot?.taxablePaise ?? null,
    cgstCents: snapshot?.cgstPaise ?? null,
    sgstCents: snapshot?.sgstPaise ?? null,
    igstCents: snapshot?.igstPaise ?? null,
  };
}

export function snapshotFromRow(row: { tax_snapshot?: unknown } | null | undefined): TaxSnapshot | null {
  return readTaxSnapshot(row?.tax_snapshot);
}

type Sql = {
  query: (text: string, values?: readonly unknown[]) => Promise<unknown>;
};

export async function saveBookingTax(db: Sql, bookingId: string, quote: TaxQuote): Promise<void> {
  const written = taxWrite(quote.snapshot);
  await db.query(
    `UPDATE bookings
     SET tax_snapshot=$2::jsonb, taxable_cents=$3, cgst_cents=$4, sgst_cents=$5, igst_cents=$6
     WHERE id=$1`,
    [bookingId, written.snapshotJson, written.taxableCents, written.cgstCents, written.sgstCents, written.igstCents],
  );
}

export async function saveHoldTax(db: Sql, holdId: string, quote: TaxQuote): Promise<void> {
  await db.query(
    `UPDATE party_holds SET tax_snapshot=$2::jsonb WHERE id=$1`,
    [holdId, taxWrite(quote.snapshot).snapshotJson],
  );
}

export function sendTaxError(res: { status: (code: number) => { json: (body: unknown) => unknown } }, error: unknown): boolean {
  if (!(error instanceof TaxUnavailable)) return false;
  res.status(error.status).json({ success: false, message: error.message, code: error.code });
  return true;
}
