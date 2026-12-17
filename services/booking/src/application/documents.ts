import type { PoolClient } from 'pg';
import { log } from '@arcade/observability';
import { financialYear, formatBookingNumber, formatDocumentNumber } from '../domain/documents';
import { SnapshotError, type ReceiptSnapshot } from '../domain/snapshot';
import { Postgres } from '../adapters/postgres';
import { loadReceiptSnapshot, type DocumentSources } from './receiptSnapshot';

type Queryable = {
  query: (text: string, values?: readonly unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
};

export type DocumentKind = 'BILL' | 'CREDIT_NOTE';

export type IssuedDocument = {
  id: string;
  bookingId: string;
  kind: DocumentKind;
  sequenceNo: number;
  documentNumber: string;
  paymentId: string | null;
  refundId: string | null;
  amountCents: number;
  currency: string;
  issuedAt: string;
};

export async function assignBookingNumber(client: PoolClient, bookingId: string, at = new Date()): Promise<string> {
  const year = financialYear(at);
  const seq = await client.query(
    `INSERT INTO booking_sequences(financial_year, last_value)
     VALUES($1, 1)
     ON CONFLICT (financial_year)
     DO UPDATE SET last_value = booking_sequences.last_value + 1
     RETURNING last_value`,
    [year],
  );
  const sequence = Number(seq.rows[0]?.last_value);
  const number = formatBookingNumber(year, sequence);
  await client.query(
    `UPDATE bookings
     SET financial_year=$2, sequence_no=$3, booking_number=$4
     WHERE id=$1 AND booking_number IS NULL`,
    [bookingId, year, sequence, number],
  );
  const saved = await client.query(`SELECT booking_number FROM bookings WHERE id=$1`, [bookingId]);
  return String(saved.rows[0]?.booking_number ?? number);
}

export async function issueDocument(
  db: Postgres,
  input: {
    bookingId: string;
    kind: DocumentKind;
    paymentId?: string | null;
    refundId?: string | null;
    amountCents: number;
    currency: string;
    issuedAt?: string;
    purpose?: 'BOOKING' | 'RESCHEDULE' | null;
    customerEmail?: string | null;
    refundReason?: string | null;
  },
  sources?: DocumentSources,
): Promise<string | null> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) return null;
  const currency = input.currency.trim();
  if (currency.length !== 3) return null;
  let snapshot: ReceiptSnapshot | null = null;
  if (sources) {
    try {
      snapshot = await loadReceiptSnapshot(db, sources, { ...input, strict: true });
    } catch (error) {
      if (error instanceof SnapshotError) {
        log('error', 'booking.document.snapshot.failed', {
          service: 'booking',
          bookingId: input.bookingId,
          code: error.code,
        });
        return null;
      }
      throw error;
    }
  }
  return db.transaction(async (client) => issueOn(client, { ...input, snapshot }, currency));
}

async function issueOn(
  client: Queryable,
  input: {
    bookingId: string;
    kind: DocumentKind;
    paymentId?: string | null;
    refundId?: string | null;
    amountCents: number;
    issuedAt?: string;
    snapshot?: ReceiptSnapshot | null;
  },
  currency: string,
): Promise<string | null> {
  const snapshot = input.snapshot ? JSON.stringify(input.snapshot) : null;
  if (input.paymentId) {
    const existing = await client.query(`SELECT document_number FROM booking_documents WHERE payment_id=$1`, [input.paymentId]);
    if (existing.rows[0]?.document_number) {
      if (snapshot) {
        await client.query(
          `UPDATE booking_documents SET snapshot=$2::jsonb WHERE payment_id=$1 AND snapshot IS NULL`,
          [input.paymentId, snapshot],
        );
      }
      return String(existing.rows[0].document_number);
    }
  }
  if (input.refundId) {
    const existing = await client.query(`SELECT document_number FROM booking_documents WHERE refund_id=$1`, [input.refundId]);
    if (existing.rows[0]?.document_number) {
      if (snapshot) {
        await client.query(
          `UPDATE booking_documents SET snapshot=$2::jsonb WHERE refund_id=$1 AND snapshot IS NULL`,
          [input.refundId, snapshot],
        );
      }
      return String(existing.rows[0].document_number);
    }
  }
  const booking = await client.query(`SELECT booking_number FROM bookings WHERE id=$1 FOR UPDATE`, [input.bookingId]);
  const bookingNumber = booking.rows[0]?.booking_number ? String(booking.rows[0].booking_number) : '';
  if (!bookingNumber) return null;
  const nextRow = await client.query(
    `SELECT COALESCE(MAX(sequence_no), 0) + 1 AS next_no FROM booking_documents WHERE booking_id=$1 AND kind=$2`,
    [input.bookingId, input.kind],
  );
  const sequence = Number(nextRow.rows[0]?.next_no ?? 1);
  const documentNumber = formatDocumentNumber(bookingNumber, input.kind, sequence);
  const inserted = await client.query(
    `INSERT INTO booking_documents(
       booking_id, kind, sequence_no, document_number, payment_id, refund_id, amount_cents, currency, issued_at, snapshot
     ) VALUES($1,$2,$3,$4,$5,$6,$7,$8, COALESCE($9::timestamptz, now()), $10::jsonb)
     ON CONFLICT (document_number) DO NOTHING
     RETURNING document_number`,
    [
      input.bookingId,
      input.kind,
      sequence,
      documentNumber,
      input.paymentId ?? null,
      input.refundId ?? null,
      input.amountCents,
      currency,
      input.issuedAt ?? null,
      snapshot,
    ],
  );
  if (inserted.rows[0]?.document_number) return String(inserted.rows[0].document_number);
  const again = input.paymentId
    ? await client.query(`SELECT document_number FROM booking_documents WHERE payment_id=$1`, [input.paymentId])
    : await client.query(`SELECT document_number FROM booking_documents WHERE refund_id=$1`, [input.refundId]);
  return again.rows[0]?.document_number ? String(again.rows[0].document_number) : null;
}

export function presentDocument(row: Record<string, unknown>): IssuedDocument {
  return {
    id: String(row.id),
    bookingId: String(row.booking_id ?? row.bookingId),
    kind: String(row.kind) === 'CREDIT_NOTE' ? 'CREDIT_NOTE' : 'BILL',
    sequenceNo: Number(row.sequence_no ?? row.sequenceNo),
    documentNumber: String(row.document_number ?? row.documentNumber),
    paymentId: row.payment_id || row.paymentId ? String(row.payment_id ?? row.paymentId) : null,
    refundId: row.refund_id || row.refundId ? String(row.refund_id ?? row.refundId) : null,
    amountCents: Number(row.amount_cents ?? row.amountCents),
    currency: String(row.currency).trim(),
    issuedAt: new Date(String(row.issued_at ?? row.issuedAt)).toISOString(),
  };
}

type PaymentWire = {
  id?: string;
  status?: string;
  purpose?: string;
  amountCents?: number;
  currency?: string;
  createdAt?: string;
  customerEmail?: string;
};
type RefundWire = { id?: string; amountCents?: number; currency?: string; createdAt?: string; reason?: string | null };

export async function syncBookingDocuments(
  db: Postgres,
  paymentServiceUrl: string,
  bookingId: string,
  sources?: DocumentSources,
): Promise<void> {
  const root = paymentServiceUrl.replace(/\/$/, '');
  const headers = { 'x-auth-subject': bookingId, 'x-auth-roles': 'ADMIN' };
  const payments = await readJson<PaymentWire[]>(`${root}/v1/payments/by-booking/${bookingId}/list`, headers);
  if (payments === null) throw new Error('Completed payments could not be loaded for receipts');
  const completed = payments
    .filter((row) => row.status === 'COMPLETED' && row.id && Number(row.amountCents) > 0)
    .sort((left, right) => {
      if (left.purpose === 'BOOKING' && right.purpose !== 'BOOKING') return -1;
      if (right.purpose === 'BOOKING' && left.purpose !== 'BOOKING') return 1;
      return String(left.createdAt ?? '').localeCompare(String(right.createdAt ?? ''));
    });
  for (const payment of completed) {
    await issueDocument(db, {
      bookingId,
      kind: 'BILL',
      paymentId: String(payment.id),
      amountCents: Number(payment.amountCents),
      currency: String(payment.currency ?? 'INR'),
      issuedAt: payment.createdAt,
      purpose: payment.purpose === 'RESCHEDULE' ? 'RESCHEDULE' : 'BOOKING',
      customerEmail: payment.customerEmail ?? null,
    }, sources);
  }
  const refunds = await readJson<RefundWire[]>(`${root}/v1/refunds/by-booking/${bookingId}`, headers);
  const owed = (refunds ?? [])
    .filter((row) => row.id && Number(row.amountCents) > 0)
    .sort((left, right) => String(left.createdAt ?? '').localeCompare(String(right.createdAt ?? '')));
  for (const refund of owed) {
    await issueDocument(db, {
      bookingId,
      kind: 'CREDIT_NOTE',
      refundId: String(refund.id),
      amountCents: Number(refund.amountCents),
      currency: String(refund.currency ?? 'INR'),
      issuedAt: refund.createdAt,
      refundReason: refund.reason ?? null,
    }, sources);
  }
}

export async function backfillDocuments(db: Postgres, paymentServiceUrl: string, sources?: DocumentSources): Promise<void> {
  const bookings = await db.query<{ id: string; payment_status: string }>(`SELECT id, payment_status FROM bookings ORDER BY created_at`);
  let missed = 0;
  for (const booking of bookings.rows) {
    try {
      await syncBookingDocuments(db, paymentServiceUrl, booking.id, sources);
    } catch {
      if (booking.payment_status === 'COMPLETED') missed += 1;
    }
  }
  if (missed > 0) throw new Error('Completed payments could not be loaded for receipts');
}

async function readJson<T>(url: string, headers: Record<string, string>): Promise<T | null> {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(3_000) });
    if (!response.ok) return null;
    const body = await response.json() as { data?: T };
    return body.data ?? null;
  } catch {
    return null;
  }
}
