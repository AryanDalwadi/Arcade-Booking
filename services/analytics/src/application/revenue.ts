import { Postgres } from '../adapters/postgres';
import {
  assembleRevenue,
  listRevenueTransactions,
  readTaxSplit,
  resolveRevenueWindow,
  RevenueQueryError,
  revenueMetrics,
  type BookingFact,
  type DocumentFact,
  type Grain,
  type PaymentFact,
  type Preset,
  type RefundFact,
  type RevenueMetric,
  type RevenueReport,
  type TransactionPage,
  type VenueFact,
} from '../domain/revenue';

export type RevenueSources = {
  payment: Postgres;
  booking: Postgres;
  catalog: Postgres;
};

const presets = new Set(['today', 'yesterday', 'last7', 'last30', 'week', 'month', 'previousMonth', 'year', 'custom']);
const grains = new Set(['day', 'week', 'month', 'year']);

export async function loadRevenueReport(sources: RevenueSources, query: Record<string, unknown>): Promise<RevenueReport> {
  const loaded = await loadRevenueFacts(sources, query, true);
  return assembleRevenue({
    query: loaded.query,
    payments: loaded.payments,
    refunds: loaded.refunds,
    bookings: loaded.bookings,
    documents: loaded.documents,
    venues: loaded.venues,
  });
}

export async function loadRevenueTransactions(sources: RevenueSources, query: Record<string, unknown>): Promise<TransactionPage> {
  const metric = typeof query.metric === 'string' && (revenueMetrics as readonly string[]).includes(query.metric)
    ? query.metric as RevenueMetric
    : null;
  if (!metric) throw new RevenueQueryError('metric must name a revenue card');
  const page = readPositiveInt(query.page, 1);
  const pageSize = Math.min(25, readPositiveInt(query.pageSize, 10));
  const kind = query.kind === 'PARTY' || query.kind === 'MACHINE' ? query.kind : undefined;
  const entry = query.entry === 'PAYMENT' || query.entry === 'REFUND' ? query.entry : undefined;
  const scopeVenueId = typeof query.scopeVenueId === 'string' && query.scopeVenueId.length > 0 ? query.scopeVenueId : undefined;
  if (scopeVenueId && !/^[0-9a-f-]{36}$/i.test(scopeVenueId)) throw new RevenueQueryError('scopeVenueId must be a venue id');
  const loaded = await loadRevenueFacts(sources, query, false);
  return listRevenueTransactions({
    query: loaded.query,
    payments: loaded.payments,
    refunds: loaded.refunds,
    bookings: loaded.bookings,
    documents: loaded.documents,
    filters: {
      metric,
      bookingNumber: typeof query.bookingNumber === 'string' && query.bookingNumber.trim() ? query.bookingNumber.trim() : undefined,
      kind,
      status: typeof query.status === 'string' && query.status.trim() ? query.status.trim() : undefined,
      provider: typeof query.provider === 'string' && query.provider.trim() ? query.provider.trim() : undefined,
      entry,
      scopeVenueId,
      scopeMachines: query.scopeMachines === 'true' || query.scopeMachines === true,
      page,
      pageSize,
    },
  });
}

async function loadRevenueFacts(sources: RevenueSources, query: Record<string, unknown>, includePrevious: boolean) {
  const preset = typeof query.preset === 'string' && presets.has(query.preset) ? query.preset as Preset : 'month';
  const grain = typeof query.grain === 'string' && grains.has(query.grain) ? query.grain as Grain : undefined;
  const venueId = typeof query.venueId === 'string' && query.venueId.length > 0 ? query.venueId : null;
  if (venueId && !/^[0-9a-f-]{36}$/i.test(venueId)) throw new RevenueQueryError('venueId must be a venue id');
  const venues = await loadVenues(sources.catalog);
  const venue = venueId ? venues.find((row) => row.id === venueId) : undefined;
  if (venueId && !venue) throw new RevenueQueryError('Venue was not found');
  const timezone = venue?.timezone || 'Asia/Kolkata';
  const window = resolveRevenueWindow({
    preset,
    from: typeof query.from === 'string' ? query.from : undefined,
    to: typeof query.to === 'string' ? query.to : undefined,
    grain,
    timezone,
  });
  const scanFrom = includePrevious && window.previousFrom < window.from ? window.previousFrom : window.from;
  const scanTo = includePrevious && window.previousTo > window.to ? window.previousTo : window.to;
  const payments = await loadPayments(sources.payment, scanFrom, scanTo);
  const refunds = await loadRefunds(sources.payment, scanFrom, scanTo);
  const missingPaymentIds = refunds.map((row) => row.paymentId).filter((id) => !payments.some((payment) => payment.id === id));
  if (missingPaymentIds.length) payments.push(...await loadPaymentsById(sources.payment, missingPaymentIds));
  const bookingIds = [...new Set([...payments.map((row) => row.bookingId), ...refunds.map((row) => row.bookingId)])];
  const bookings = (bookingIds.length ? await loadBookings(sources.booking, bookingIds) : [])
    .filter((row) => matchesSharedFilters(row, query));
  const allowed = new Set(bookings.map((row) => row.id));
  const filteredPayments = payments.filter((row) => allowed.has(row.bookingId));
  const filteredRefunds = refunds.filter((row) => allowed.has(row.bookingId));
  const documents = bookings.length
    ? await loadDocuments(sources.booking, filteredPayments.map((row) => row.id), filteredRefunds.map((row) => row.id))
    : [];
  return {
    query: {
      ...window,
      timezone,
      venueId,
      currency: 'INR',
    },
    payments: filteredPayments,
    refunds: filteredRefunds,
    bookings,
    documents,
    venues,
  };
}

function matchesSharedFilters(booking: BookingFact, query: Record<string, unknown>): boolean {
  const kind = query.kind === 'PARTY' || query.kind === 'MACHINE' ? query.kind : null;
  if (kind === 'PARTY' && !booking.venueId) return false;
  if (kind === 'MACHINE' && booking.venueId) return false;
  if (typeof query.status === 'string' && query.status && booking.status !== query.status) return false;
  if (typeof query.paymentStatus === 'string' && query.paymentStatus && booking.paymentStatus !== query.paymentStatus) return false;
  return true;
}

function readPositiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return parsed;
}

async function loadVenues(db: Postgres): Promise<VenueFact[]> {
  const rows = await db.query<{ id: string; name: string; timezone: string | null }>(
    'SELECT id, name, timezone FROM venues',
  );
  return rows.rows.map((row) => ({ id: row.id, name: row.name, timezone: row.timezone || 'Asia/Kolkata' }));
}

async function loadPayments(db: Postgres, from: Date, to: Date): Promise<PaymentFact[]> {
  const rows = await db.query<{
    id: string;
    booking_id: string;
    amount_cents: number;
    currency: string;
    provider: string;
    purpose: string;
    captured_at: Date;
    gateway_fee_cents: number | null;
    gateway_tax_cents: number | null;
    gateway_fee_source: string | null;
  }>(
    `SELECT p.id, p.booking_id, p.amount_cents, p.currency, p.provider, COALESCE(p.purpose, 'BOOKING') AS purpose,
            COALESCE(
              (SELECT MIN(e.created_at) FROM payment_events e WHERE e.payment_id = p.id AND e.to_status = 'COMPLETED'),
              p.amount_verified_at,
              p.created_at
            ) AS captured_at,
            p.gateway_fee_cents, p.gateway_tax_cents, p.gateway_fee_source
     FROM payments p
     WHERE p.status = 'COMPLETED'
       AND COALESCE(
         (SELECT MIN(e.created_at) FROM payment_events e WHERE e.payment_id = p.id AND e.to_status = 'COMPLETED'),
         p.amount_verified_at,
         p.created_at
       ) >= $1
       AND COALESCE(
         (SELECT MIN(e.created_at) FROM payment_events e WHERE e.payment_id = p.id AND e.to_status = 'COMPLETED'),
         p.amount_verified_at,
         p.created_at
       ) < $2`,
    [from.toISOString(), to.toISOString()],
  );
  return rows.rows.map((row) => ({
    id: row.id,
    bookingId: row.booking_id,
    amountCents: Number(row.amount_cents),
    currency: String(row.currency).trim(),
    provider: row.provider,
    purpose: row.purpose,
    capturedAt: new Date(row.captured_at).toISOString(),
    gatewayFeeCents: row.gateway_fee_cents == null ? null : Number(row.gateway_fee_cents),
    gatewayTaxCents: row.gateway_tax_cents == null ? null : Number(row.gateway_tax_cents),
    gatewayFeeSource: row.gateway_fee_source,
  }));
}

async function loadPaymentsById(db: Postgres, ids: string[]): Promise<PaymentFact[]> {
  const rows = await db.query<{
    id: string;
    booking_id: string;
    amount_cents: number;
    currency: string;
    provider: string;
    purpose: string;
    captured_at: Date;
    gateway_fee_cents: number | null;
    gateway_tax_cents: number | null;
    gateway_fee_source: string | null;
  }>(
    `SELECT p.id, p.booking_id, p.amount_cents, p.currency, p.provider, COALESCE(p.purpose, 'BOOKING') AS purpose,
            COALESCE(
              (SELECT MIN(e.created_at) FROM payment_events e WHERE e.payment_id = p.id AND e.to_status = 'COMPLETED'),
              p.amount_verified_at,
              p.created_at
            ) AS captured_at,
            p.gateway_fee_cents, p.gateway_tax_cents, p.gateway_fee_source
     FROM payments p
     WHERE p.status = 'COMPLETED' AND p.id = ANY($1::uuid[])`,
    [ids],
  );
  return rows.rows.map((row) => ({
    id: row.id,
    bookingId: row.booking_id,
    amountCents: Number(row.amount_cents),
    currency: String(row.currency).trim(),
    provider: row.provider,
    purpose: row.purpose,
    capturedAt: new Date(row.captured_at).toISOString(),
    gatewayFeeCents: row.gateway_fee_cents == null ? null : Number(row.gateway_fee_cents),
    gatewayTaxCents: row.gateway_tax_cents == null ? null : Number(row.gateway_tax_cents),
    gatewayFeeSource: row.gateway_fee_source,
  }));
}

async function loadRefunds(db: Postgres, from: Date, to: Date): Promise<RefundFact[]> {
  const rows = await db.query<{
    id: string;
    booking_id: string;
    payment_id: string;
    amount_cents: number;
    currency: string;
    created_at: Date;
  }>(
    `SELECT id, booking_id, payment_id, amount_cents, currency, created_at
     FROM refunds
     WHERE status <> 'REFUND_FAILED' AND created_at >= $1 AND created_at < $2`,
    [from.toISOString(), to.toISOString()],
  );
  return rows.rows.map((row) => ({
    id: row.id,
    bookingId: row.booking_id,
    paymentId: row.payment_id,
    amountCents: Number(row.amount_cents),
    currency: String(row.currency).trim(),
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

async function loadBookings(db: Postgres, ids: string[]): Promise<BookingFact[]> {
  const rows = await db.query<{
    id: string;
    booking_number: string | null;
    payment_status: string;
    status: string;
    venue_id: string | null;
    machine_id: string | null;
    amount_cents: number;
    package_cents: number | null;
    coupon_discount_cents: number | null;
    promotion_discount_cents: number | null;
    loyalty_discount_cents: number | null;
    tax_snapshot: unknown;
  }>(
    `SELECT id, booking_number, status, payment_status, venue_id, machine_id, amount_cents, package_cents,
            coupon_discount_cents, promotion_discount_cents, loyalty_discount_cents, tax_snapshot
     FROM bookings WHERE id = ANY($1::uuid[])`,
    [ids],
  );
  const addons = await db.query<{ booking_id: string; cents: number }>(
    `SELECT booking_id, COALESCE(SUM(line_total_cents), 0)::int AS cents
     FROM booking_addons WHERE booking_id = ANY($1::uuid[]) GROUP BY booking_id`,
    [ids],
  );
  const addonCents = new Map(addons.rows.map((row) => [row.booking_id, Number(row.cents)]));
  return rows.rows.map((row) => ({
    id: row.id,
    bookingNumber: row.booking_number ?? undefined,
    paymentStatus: row.payment_status,
    status: row.status,
    venueId: row.venue_id,
    machineId: row.machine_id,
    amountCents: Number(row.amount_cents),
    packageCents: Number(row.package_cents ?? 0),
    addonCents: addonCents.get(row.id) ?? 0,
    couponDiscountCents: Number(row.coupon_discount_cents ?? 0),
    promotionDiscountCents: Number(row.promotion_discount_cents ?? 0),
    loyaltyDiscountCents: Number(row.loyalty_discount_cents ?? 0),
    taxSnapshot: readTaxSplit(row.tax_snapshot),
  }));
}

async function loadDocuments(db: Postgres, paymentIds: string[], refundIds: string[]): Promise<DocumentFact[]> {
  if (paymentIds.length === 0 && refundIds.length === 0) return [];
  const rows = await db.query<{
    payment_id: string | null;
    refund_id: string | null;
    amount_cents: number;
    snapshot: unknown;
  }>(
    `SELECT payment_id, refund_id, amount_cents, snapshot
     FROM booking_documents
     WHERE (payment_id IS NOT NULL AND payment_id = ANY($1::uuid[]))
        OR (refund_id IS NOT NULL AND refund_id = ANY($2::uuid[]))`,
    [paymentIds, refundIds],
  );
  return rows.rows.map((row) => ({
    paymentId: row.payment_id,
    refundId: row.refund_id,
    amountCents: Number(row.amount_cents),
    tax: readTaxSplit(row.snapshot),
  }));
}
