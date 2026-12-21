import type { Postgres } from '../adapters/postgres';
import {
  assembleSnapshot,
  readStoredSnapshot,
  SnapshotError,
  type ReceiptLine,
  type ReceiptSnapshot,
  type ReceiptTax,
  type ReceiptVenue,
} from '../domain/snapshot';
import { readTaxSnapshot, refundTaxShare } from '../domain/tax';
export type DocumentSources = {
  catalogUrl: string;
  identityUrl: string;
  paymentUrl: string;
};

export type SnapshotRequest = {
  bookingId: string;
  kind: 'BILL' | 'CREDIT_NOTE';
  paymentId?: string | null;
  refundId?: string | null;
  amountCents: number;
  currency: string;
  purpose?: 'BOOKING' | 'RESCHEDULE' | null;
  customerEmail?: string | null;
  refundReason?: string | null;
  strict: boolean;
};

type BookingRow = {
  id: string;
  user_id: string;
  booking_number: string | null;
  start_at: Date | string;
  duration_minutes: number;
  guest_count: number | null;
  package_code: string | null;
  machine_id: string | null;
  venue_id: string | null;
  amount_cents: number;
  package_cents: number | null;
  promotion_discount_cents: number | null;
  coupon_discount_cents: number | null;
  coupon_code: string | null;
  promotion_id: string | null;
  loyalty_points: number | null;
  loyalty_discount_cents: number | null;
  currency: string;
  tax_snapshot: unknown;
};

type AddonRow = { name: string; quantity: number; unit_price_cents: number; line_total_cents: number };
type PaymentWire = {
  id?: string;
  status?: string;
  purpose?: string;
  provider?: string;
  providerReference?: string | null;
  razorpayPaymentId?: string | null;
  customerEmail?: string;
};
type RefundWire = { id?: string; paymentId?: string; reason?: string | null };
type UserWire = { displayName?: string; email?: string };
type VenueWire = { name?: string; mall?: string; address?: string; city?: string; phone?: string };
type MachineWire = { id?: string; name?: string };

export async function loadReceiptSnapshot(db: Postgres, sources: DocumentSources, input: SnapshotRequest): Promise<ReceiptSnapshot> {
  const booking = (await db.query<BookingRow>(
    `SELECT id, user_id, booking_number, start_at, duration_minutes, guest_count, package_code,
            machine_id, venue_id, amount_cents, package_cents, promotion_discount_cents,
            coupon_discount_cents, coupon_code, promotion_id, loyalty_points, loyalty_discount_cents, currency,
            tax_snapshot
     FROM bookings WHERE id=$1`,
    [input.bookingId],
  )).rows[0];
  if (!booking?.booking_number) {
    throw new SnapshotError('PAYMENT_UNAVAILABLE', 'Booking number is not assigned');
  }
  const addons = (await db.query<AddonRow>(
    `SELECT name, quantity, unit_price_cents, line_total_cents
     FROM booking_addons WHERE booking_id=$1 ORDER BY name`,
    [input.bookingId],
  )).rows;
  const promotionName = booking.promotion_id
    ? String((await db.query<{ name: string }>(`SELECT name FROM promotions WHERE id=$1`, [booking.promotion_id])).rows[0]?.name ?? '')
    : '';
  const headers = { 'x-auth-subject': input.bookingId, 'x-auth-roles': 'ADMIN' };
  const [user, venue, machines, payments, refunds] = await Promise.all([
    readJson<UserWire>(`${sources.identityUrl.replace(/\/$/, '')}/v1/users/${booking.user_id}`, headers),
    booking.venue_id
      ? readJson<VenueWire>(`${sources.catalogUrl.replace(/\/$/, '')}/v1/venues/${booking.venue_id}`, headers)
      : Promise.resolve(null),
    booking.machine_id
      ? readJson<MachineWire[]>(`${sources.catalogUrl.replace(/\/$/, '')}/v1/machines`, headers)
      : Promise.resolve(null),
    readJson<PaymentWire[]>(`${sources.paymentUrl.replace(/\/$/, '')}/v1/payments/by-booking/${input.bookingId}/list`, headers),
    input.kind === 'CREDIT_NOTE'
      ? readJson<RefundWire[]>(`${sources.paymentUrl.replace(/\/$/, '')}/v1/refunds/by-booking/${input.bookingId}`, headers)
      : Promise.resolve(null),
  ]);
  const payment = (payments ?? []).find((row) => row.id && row.id === input.paymentId);
  if (input.kind === 'BILL' && input.strict && !payment) {
    throw new SnapshotError('PAYMENT_UNAVAILABLE', 'Completed payment could not be loaded');
  }
  const purpose = input.purpose ?? (payment?.purpose === 'RESCHEDULE' ? 'RESCHEDULE' : 'BOOKING');
  const refund = (refunds ?? []).find((row) => row.id && row.id === input.refundId);
  const refundPaymentId = refund?.paymentId ?? null;
  const related = input.kind === 'CREDIT_NOTE'
    ? await relatedBillNumber(db, input.bookingId, refundPaymentId)
    : null;
  const method = payment?.provider === 'RAZORPAY' || payment?.provider === 'SIMULATED' ? payment.provider : null;
  const reference = payment?.provider === 'RAZORPAY'
    ? (payment.razorpayPaymentId || payment.providerReference || null)
    : (payment?.providerReference && payment.providerReference !== 'pending' ? payment.providerReference : null);
  const email = (payment?.customerEmail || input.customerEmail || user?.email || '').trim();
  const venueView = venueViewFrom(venue);
  const machineName = (machines ?? []).find((row) => row.id === booking.machine_id)?.name ?? null;
  return assembleSnapshot({
    bookingNumber: String(booking.booking_number),
    bookingId: booking.id,
    startAt: new Date(booking.start_at).toISOString(),
    durationMinutes: Number(booking.duration_minutes),
    guestCount: booking.guest_count == null ? null : Number(booking.guest_count),
    packageCode: booking.package_code,
    machineName,
    venueId: booking.venue_id,
    billTo: { name: user?.displayName ?? '', email },
    venue: venueView,
    addons: addons.map(addonLine),
    promotionName,
    promotionCents: Number(booking.promotion_discount_cents ?? 0),
    couponCode: booking.coupon_code,
    couponCents: Number(booking.coupon_discount_cents ?? 0),
    loyaltyPoints: Number(booking.loyalty_points ?? 0),
    loyaltyCents: Number(booking.loyalty_discount_cents ?? 0),
    packageCents: Number(booking.package_cents ?? 0),
    bookingAmountCents: Number(booking.amount_cents),
    collectedCents: input.amountCents,
    currency: input.currency,
    method,
    reference,
    purpose: input.kind === 'CREDIT_NOTE' ? null : purpose,
    kind: input.kind,
    relatedDocumentNumber: related,
    refundReason: input.refundReason ?? refund?.reason ?? null,
    strict: input.strict,
    tax: receiptTax(booking, input),
  });
}

function receiptTax(booking: BookingRow, input: SnapshotRequest): ReceiptTax | null {
  const saved = readTaxSnapshot(booking.tax_snapshot);
  if (!saved) return null;
  if (input.kind !== 'CREDIT_NOTE') {
    return {
      mode: saved.mode,
      taxablePaise: saved.taxablePaise,
      cgstPaise: saved.cgstPaise,
      sgstPaise: saved.sgstPaise,
      igstPaise: saved.igstPaise,
      taxPaise: saved.taxPaise,
      payablePaise: saved.payablePaise,
      intraState: saved.intraState,
      gstRateBps: saved.gstRateBps,
      cgstRateBps: saved.cgstRateBps,
      sgstRateBps: saved.sgstRateBps,
      igstRateBps: saved.igstRateBps,
    };
  }
  const share = refundTaxShare(saved, input.amountCents, Number(booking.amount_cents));
  return {
    mode: saved.mode,
    taxablePaise: share.taxablePaise,
    cgstPaise: share.cgstPaise,
    sgstPaise: share.sgstPaise,
    igstPaise: share.igstPaise,
    taxPaise: share.taxPaise,
    payablePaise: input.amountCents,
    intraState: saved.intraState,
    gstRateBps: saved.gstRateBps,
    cgstRateBps: saved.cgstRateBps,
    sgstRateBps: saved.sgstRateBps,
    igstRateBps: saved.igstRateBps,
  };
}

export async function ensureDocumentSnapshot(
  db: Postgres,
  sources: DocumentSources,
  row: Record<string, unknown>,
): Promise<ReceiptSnapshot> {
  const stored = readStoredSnapshot(row.snapshot);
  if (stored) return enrichStoredTaxRates(db, row, stored);
  const snapshot = await loadReceiptSnapshot(db, sources, {
    bookingId: String(row.booking_id ?? row.bookingId),
    kind: String(row.kind) === 'CREDIT_NOTE' ? 'CREDIT_NOTE' : 'BILL',
    paymentId: row.payment_id || row.paymentId ? String(row.payment_id ?? row.paymentId) : null,
    refundId: row.refund_id || row.refundId ? String(row.refund_id ?? row.refundId) : null,
    amountCents: Number(row.amount_cents ?? row.amountCents),
    currency: String(row.currency),
    strict: false,
  });
  const saved = await db.query<{ snapshot: unknown }>(
    `UPDATE booking_documents SET snapshot=$2::jsonb WHERE id=$1 AND snapshot IS NULL RETURNING snapshot`,
    [row.id, JSON.stringify(snapshot)],
  );
  return readStoredSnapshot(saved.rows[0]?.snapshot) ?? snapshot;
}

async function enrichStoredTaxRates(
  db: Postgres,
  row: Record<string, unknown>,
  stored: ReceiptSnapshot,
): Promise<ReceiptSnapshot> {
  if (!stored.tax || typeof stored.tax.gstRateBps === 'number') return stored;
  const bookingId = String(row.booking_id ?? row.bookingId ?? stored.bookingId);
  const found = await db.query<{ tax_snapshot: unknown }>(
    'SELECT tax_snapshot FROM bookings WHERE id=$1',
    [bookingId],
  );
  const saved = readTaxSnapshot(found.rows[0]?.tax_snapshot);
  if (!saved) return stored;
  const next: ReceiptSnapshot = {
    ...stored,
    tax: {
      ...stored.tax,
      gstRateBps: saved.gstRateBps,
      cgstRateBps: saved.cgstRateBps,
      sgstRateBps: saved.sgstRateBps,
      igstRateBps: saved.igstRateBps,
    },
  };
  if (row.id) {
    await db.query(
      'UPDATE booking_documents SET snapshot=$2::jsonb WHERE id=$1',
      [row.id, JSON.stringify(next)],
    ).catch(() => undefined);
  }
  return next;
}

async function relatedBillNumber(db: Postgres, bookingId: string, paymentId: string | null): Promise<string | null> {
  if (paymentId) {
    const linked = await db.query<{ document_number: string }>(
      `SELECT document_number FROM booking_documents WHERE payment_id=$1 AND kind='BILL'`,
      [paymentId],
    );
    if (linked.rows[0]?.document_number) return String(linked.rows[0].document_number);
  }
  const first = await db.query<{ document_number: string }>(
    `SELECT document_number FROM booking_documents
     WHERE booking_id=$1 AND kind='BILL'
     ORDER BY sequence_no LIMIT 1`,
    [bookingId],
  );
  return first.rows[0]?.document_number ? String(first.rows[0].document_number) : null;
}

function addonLine(row: AddonRow): ReceiptLine {
  return {
    name: String(row.name),
    quantity: Number(row.quantity),
    unitCents: Number(row.unit_price_cents),
    totalCents: Number(row.line_total_cents),
  };
}

function venueViewFrom(venue: VenueWire | null): ReceiptVenue | null {
  if (!venue?.name?.trim()) return null;
  return {
    name: venue.name.trim(),
    mall: venue.mall?.trim() ?? '',
    address: venue.address?.trim() ?? '',
    city: venue.city?.trim() ?? '',
    phone: venue.phone?.trim() ?? '',
  };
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
