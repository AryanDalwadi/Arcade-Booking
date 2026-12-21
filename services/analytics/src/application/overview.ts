import { Postgres } from '../adapters/postgres';
import {
  assembleOverview,
  bookingRecordMetrics,
  listBookingRecords,
  type BookingRecordMetric,
  type CancellationFact,
  type CashNet,
  type DowntimeFact,
  type MachineFact,
  type OverviewBooking,
  type PackageFact,
} from '../domain/overview';
import {
  resolveRevenueWindow,
  RevenueQueryError,
  type Grain,
  type Preset,
  type VenueFact,
} from '../domain/revenue';
import type { RevenueSources } from './revenue';

const presets = new Set(['today', 'yesterday', 'last7', 'last30', 'week', 'month', 'previousMonth', 'year', 'custom']);
const grains = new Set(['day', 'week', 'month', 'year']);
const statuses = new Set(['PENDING_PAYMENT', 'CONFIRMED', 'PAYMENT_FAILED', 'CANCELLED', 'EXPIRED', 'COMPLETED']);
const paymentStatuses = new Set(['PENDING', 'COMPLETED', 'FAILED']);

export async function loadOverview(sources: RevenueSources, query: Record<string, unknown>) {
  const loaded = await loadOverviewFacts(sources, query);
  return assembleOverview(loaded);
}

export async function loadBookingRecords(sources: RevenueSources, query: Record<string, unknown>) {
  const metric = typeof query.metric === 'string' && (bookingRecordMetrics as string[]).includes(query.metric)
    ? query.metric as BookingRecordMetric
    : null;
  if (!metric) throw new RevenueQueryError('metric must name an analytics card');
  const loaded = await loadOverviewFacts(sources, query);
  return listBookingRecords({
    ...loaded,
    metric,
    packageCode: typeof query.packageCode === 'string' ? query.packageCode : undefined,
    scopeVenueId: typeof query.scopeVenueId === 'string' && query.scopeVenueId ? query.scopeVenueId : undefined,
    hour: readOptionalInt(query.hour),
    weekday: readOptionalInt(query.weekday),
    bucket: typeof query.bucket === 'string' && query.bucket.trim() ? query.bucket.trim() : undefined,
    grain: loaded.grain,
    bookingNumber: typeof query.bookingNumber === 'string' && query.bookingNumber.trim() ? query.bookingNumber.trim() : undefined,
    page: readPositiveInt(query.page, 1),
    pageSize: Math.min(25, readPositiveInt(query.pageSize, 10)),
  });
}

async function loadOverviewFacts(sources: RevenueSources, query: Record<string, unknown>) {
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
  const scanFrom = window.previousFrom < window.from ? window.previousFrom : window.from;
  const scanTo = window.previousTo > window.to ? window.previousTo : window.to;
  const bookings = await loadBookings(sources.booking, scanFrom, scanTo);
  const ids = bookings.map((row) => row.id);
  const [cash, cancellations, packages, machines, downtime] = await Promise.all([
    ids.length ? loadCash(sources.payment, ids) : Promise.resolve([] as CashNet[]),
    loadCancellations(sources.booking, scanFrom, scanTo),
    loadPackages(sources.catalog),
    loadMachines(sources.catalog),
    loadDowntime(sources.catalog),
  ]);
  return {
    ...window,
    timezone,
    filters: {
      venueId,
      kind: query.kind === 'PARTY' || query.kind === 'MACHINE' ? query.kind as 'PARTY' | 'MACHINE' : undefined,
      status: typeof query.status === 'string' && statuses.has(query.status) ? query.status : undefined,
      paymentStatus: typeof query.paymentStatus === 'string' && paymentStatuses.has(query.paymentStatus) ? query.paymentStatus : undefined,
    },
    bookings,
    cash,
    cancellations,
    venues,
    packages,
    machines,
    downtime,
  };
}

async function loadVenues(db: Postgres): Promise<VenueFact[]> {
  const rows = await db.query<{ id: string; name: string; timezone: string | null }>(
    'SELECT id, name, timezone FROM venues',
  );
  return rows.rows.map((row) => ({ id: row.id, name: row.name, timezone: row.timezone || 'Asia/Kolkata' }));
}

async function loadBookings(db: Postgres, from: Date, to: Date): Promise<OverviewBooking[]> {
  const rows = await db.query<{
    id: string;
    booking_number: string | null;
    user_id: string;
    venue_id: string | null;
    machine_id: string | null;
    package_code: string | null;
    guest_count: number | null;
    start_at: Date;
    duration_minutes: number;
    amount_cents: number;
    package_cents: number | null;
    status: string;
    payment_status: string;
    created_at: Date;
  }>(
    `SELECT id, booking_number, user_id, venue_id, machine_id, package_code, guest_count,
            start_at, duration_minutes, amount_cents, package_cents, status, payment_status, created_at
     FROM bookings
     WHERE (start_at >= $1 AND start_at < $2) OR (created_at >= $1 AND created_at < $2)`,
    [from.toISOString(), to.toISOString()],
  );
  return rows.rows.map((row) => ({
    id: row.id,
    bookingNumber: row.booking_number || row.id,
    userId: row.user_id,
    venueId: row.venue_id,
    machineId: row.machine_id,
    packageCode: row.package_code,
    guestCount: row.guest_count == null ? null : Number(row.guest_count),
    startAt: new Date(row.start_at).toISOString(),
    durationMinutes: Number(row.duration_minutes),
    amountCents: Number(row.amount_cents),
    packageCents: Number(row.package_cents ?? 0),
    status: row.status,
    paymentStatus: row.payment_status,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

async function loadCash(db: Postgres, ids: string[]): Promise<CashNet[]> {
  const payments = await db.query<{ booking_id: string; cents: number }>(
    `SELECT booking_id, COALESCE(SUM(amount_cents), 0)::int AS cents
     FROM payments WHERE status = 'COMPLETED' AND booking_id = ANY($1::uuid[])
     GROUP BY booking_id`,
    [ids],
  );
  const refunds = await db.query<{ booking_id: string; cents: number }>(
    `SELECT booking_id, COALESCE(SUM(amount_cents), 0)::int AS cents
     FROM refunds WHERE status <> 'REFUND_FAILED' AND booking_id = ANY($1::uuid[])
     GROUP BY booking_id`,
    [ids],
  );
  const paid = new Map(payments.rows.map((row) => [row.booking_id, Number(row.cents)]));
  const refunded = new Map(refunds.rows.map((row) => [row.booking_id, Number(row.cents)]));
  return ids.map((bookingId) => ({
    bookingId,
    paidCents: paid.get(bookingId) ?? 0,
    refundCents: refunded.get(bookingId) ?? 0,
  }));
}

async function loadCancellations(db: Postgres, from: Date, to: Date): Promise<CancellationFact[]> {
  const rows = await db.query<{
    booking_id: string;
    status: string;
    reason_code: string;
    refund_cents: number;
    created_at: Date;
  }>(
    `SELECT booking_id, status, reason_code, refund_cents, created_at
     FROM booking_cancellations
     WHERE (created_at >= $1 AND created_at < $2) OR status = 'REQUESTED'`,
    [from.toISOString(), to.toISOString()],
  );
  return rows.rows.map((row) => ({
    bookingId: row.booking_id,
    status: row.status,
    reasonCode: row.reason_code,
    refundCents: Number(row.refund_cents),
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

async function loadPackages(db: Postgres): Promise<PackageFact[]> {
  const rows = await db.query<{ venue_id: string; code: string; name: string; active: boolean }>(
    'SELECT venue_id, code, name, active FROM venue_packages',
  );
  return rows.rows.map((row) => ({ venueId: row.venue_id, code: row.code, name: row.name, active: row.active }));
}

async function loadMachines(db: Postgres): Promise<MachineFact[]> {
  const rows = await db.query<{ id: string; name: string; status: string }>(
    'SELECT id, name, status FROM machines',
  );
  return rows.rows.map((row) => ({ id: row.id, name: row.name, status: row.status }));
}

async function loadDowntime(db: Postgres): Promise<DowntimeFact[]> {
  const rows = await db.query<{ machine_id: string; starts_at: Date; ends_at: Date }>(
    `SELECT u.machine_id, d.starts_at, d.ends_at
     FROM machine_downtime d
     JOIN machine_units u ON u.id = d.unit_id`,
  );
  return rows.rows.map((row) => ({
    machineId: row.machine_id,
    startsAt: new Date(row.starts_at).toISOString(),
    endsAt: new Date(row.ends_at).toISOString(),
  }));
}

function readPositiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return parsed;
}

function readOptionalInt(value: unknown): number | undefined {
  const parsed = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  if (!Number.isInteger(parsed)) return undefined;
  return parsed;
}
