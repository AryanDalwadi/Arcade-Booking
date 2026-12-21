import {
  bucketKeys,
  resolveRevenueWindow,
  zonedYmd,
  type Grain,
  type Preset,
  type VenueFact,
} from './revenue';

export type OverviewBooking = {
  id: string;
  bookingNumber: string;
  userId: string;
  venueId: string | null;
  machineId: string | null;
  packageCode: string | null;
  guestCount: number | null;
  startAt: string;
  durationMinutes: number;
  amountCents: number;
  packageCents: number;
  status: string;
  paymentStatus: string;
  createdAt: string;
};

export type CashNet = {
  bookingId: string;
  paidCents: number;
  refundCents: number;
};

export type CancellationFact = {
  bookingId: string;
  status: string;
  reasonCode: string;
  refundCents: number;
  createdAt: string;
};

export type PackageFact = {
  venueId: string;
  code: string;
  name: string;
  active: boolean;
};

export type MachineFact = {
  id: string;
  name: string;
  status: string;
};

export type DowntimeFact = {
  machineId: string;
  startsAt: string;
  endsAt: string;
};

export type OverviewFilters = {
  venueId: string | null;
  kind?: 'PARTY' | 'MACHINE';
  status?: string;
  paymentStatus?: string;
};

export type BookingRecordMetric =
  | 'totalBookings' | 'partyBookings' | 'machineBookings' | 'newBookings' | 'cancelledBookings'
  | 'confirmedBookings' | 'completedBookings'
  | 'abv' | 'partyAbv' | 'machineAbv'
  | 'cancellationRate' | 'partyCancellation' | 'machineCancellation'
  | 'unpaidPending' | 'unpaidFailed' | 'unpaidExpired'
  | 'pendingCancellations' | 'refundCancellations'
  | 'package' | 'venueBookings' | 'utilization' | 'peak'
  | 'weekdayVisits' | 'weekendVisits';

export const bookingRecordMetrics: BookingRecordMetric[] = [
  'totalBookings', 'partyBookings', 'machineBookings', 'newBookings', 'cancelledBookings',
  'confirmedBookings', 'completedBookings',
  'abv', 'partyAbv', 'machineAbv',
  'cancellationRate', 'partyCancellation', 'machineCancellation',
  'unpaidPending', 'unpaidFailed', 'unpaidExpired',
  'pendingCancellations', 'refundCancellations',
  'package', 'venueBookings', 'utilization', 'peak',
  'weekdayVisits', 'weekendVisits',
];

const paidStatuses = new Set(['CONFIRMED', 'COMPLETED', 'CANCELLED']);
const machineOpen = '11:00';
const machineClose = '21:00';
const machineZone = 'Asia/Kolkata';

export function isPaidBooking(booking: OverviewBooking): boolean {
  return booking.paymentStatus === 'COMPLETED' && paidStatuses.has(booking.status);
}

export function assembleOverview(input: {
  from: Date;
  to: Date;
  previousFrom: Date;
  previousTo: Date;
  grain: Grain;
  timezone: string;
  filters: OverviewFilters;
  bookings: OverviewBooking[];
  cash: CashNet[];
  cancellations: CancellationFact[];
  venues: VenueFact[];
  packages: PackageFact[];
  machines: MachineFact[];
  downtime: DowntimeFact[];
}) {
  const cash = new Map(input.cash.map((row) => [row.bookingId, row.paidCents - row.refundCents]));
  const venues = new Map(input.venues.map((row) => [row.id, row]));
  const current = summarize(input.bookings, cash, input.filters, venues, input.from, input.to, input.timezone);
  const previous = summarize(input.bookings, cash, input.filters, venues, input.previousFrom, input.previousTo, input.timezone);
  const packages = packageSales(current.paidVisit, cash, input.packages, input.filters);
  const utilization = machineUtilization(input.bookings, input.machines, input.downtime, input.filters, input.from, input.to, input.grain, input.timezone);
  const demand = peakDemand(current.paidVisit, venues, input.timezone);
  const cancellationRows = input.cancellations.filter((row) => {
    const created = new Date(row.createdAt);
    return created >= input.from && created < input.to;
  });

  return {
    timezone: input.timezone,
    from: input.from.toISOString(),
    to: input.to.toISOString(),
    previousFrom: input.previousFrom.toISOString(),
    previousTo: input.previousTo.toISOString(),
    grain: input.grain,
    venueId: input.filters.venueId,
    machineVenueAssigned: false,
    bookings: {
      total: current.paidVisit.length,
      party: current.paidVisit.filter((row) => row.venueId).length,
      machine: current.paidVisit.filter((row) => !row.venueId).length,
      created: current.paidCreated.length,
      cancelled: current.paidVisit.filter((row) => row.status === 'CANCELLED').length,
      previousTotal: previous.paidVisit.length,
      byStatus: (['CONFIRMED', 'COMPLETED', 'CANCELLED'] as const).map((status) => ({
        status,
        count: current.paidVisit.filter((row) => row.status === status).length,
      })),
      unpaid: {
        pending: current.unpaid.filter((row) => row.status === 'PENDING_PAYMENT').length,
        failed: current.unpaid.filter((row) => row.status === 'PAYMENT_FAILED').length,
        expired: current.unpaid.filter((row) => row.status === 'EXPIRED').length,
      },
      series: series(current.paidVisit, input.from, input.to, input.grain, input.timezone, venues),
    },
    cancellations: {
      rate: rate(current.paidVisit.filter((row) => row.status === 'CANCELLED').length, current.paidVisit.length),
      partyRate: rate(
        current.paidVisit.filter((row) => row.venueId && row.status === 'CANCELLED').length,
        current.paidVisit.filter((row) => row.venueId).length,
      ),
      machineRate: rate(
        current.paidVisit.filter((row) => !row.venueId && row.status === 'CANCELLED').length,
        current.paidVisit.filter((row) => !row.venueId).length,
      ),
      previousRate: rate(previous.paidVisit.filter((row) => row.status === 'CANCELLED').length, previous.paidVisit.length),
      pendingRequests: cancellationRows.filter((row) => row.status === 'REQUESTED').length,
      refundRelated: current.paidVisit.filter((row) => row.status === 'CANCELLED' && refunded(row, cash)).length,
      reasons: reasonCounts(current.paidVisit, input.cancellations),
      byVenue: venueCancel(current.paidVisit, venues),
      series: cancelSeries(current.paidVisit, input.from, input.to, input.grain, input.timezone, venues),
    },
    abv: {
      cents: average(current.paidVisit, cash),
      partyCents: average(current.paidVisit.filter((row) => row.venueId), cash),
      machineCents: average(current.paidVisit.filter((row) => !row.venueId), cash),
      previousCents: average(previous.paidVisit, cash),
      series: abvSeries(current.paidVisit, cash, input.from, input.to, input.grain, input.timezone, venues),
    },
    venues: venuePerformance(current.paidVisit, cash, venues, input.filters.venueId),
    packages,
    utilization,
    demand,
  };
}

export function listBookingRecords(input: {
  from: Date;
  to: Date;
  timezone: string;
  filters: OverviewFilters;
  bookings: OverviewBooking[];
  cash: CashNet[];
  cancellations: CancellationFact[];
  venues: VenueFact[];
  metric: BookingRecordMetric;
  packageCode?: string;
  scopeVenueId?: string;
  hour?: number;
  weekday?: number;
  bucket?: string;
  grain?: Grain;
  bookingNumber?: string;
  page: number;
  pageSize: number;
}) {
  const cash = new Map(input.cash.map((row) => [row.bookingId, row.paidCents - row.refundCents]));
  const venues = new Map(input.venues.map((row) => [row.id, row]));
  const current = summarize(input.bookings, cash, input.filters, venues, input.from, input.to, input.timezone);
  let rows = selectRecords(current, input, cash, venues);
  if (input.bookingNumber) {
    const needle = input.bookingNumber.toLowerCase();
    rows = rows.filter((row) => row.bookingNumber.toLowerCase().includes(needle));
  }
  if (input.bucket && input.grain) {
    rows = rows.filter((row) => bucketFor(row, input.grain as Grain, venues, input.timezone) === input.bucket);
  }
  rows.sort((left, right) => right.startAt.localeCompare(left.startAt) || right.id.localeCompare(left.id));
  const pageSize = input.pageSize;
  const totalRows = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const page = Math.min(input.page, totalPages);
  const start = (page - 1) * pageSize;
  return {
    metric: input.metric,
    rows: rows.slice(start, start + pageSize).map((row) => ({
      id: row.id,
      startAt: row.startAt,
      createdAt: row.createdAt,
      bookingNumber: row.bookingNumber,
      kind: row.venueId ? 'PARTY' as const : 'MACHINE' as const,
      status: row.status,
      paymentStatus: row.paymentStatus,
      packageCode: row.packageCode,
      guestCount: row.guestCount,
      durationMinutes: row.durationMinutes,
      amountCents: recordAmount(input.metric, row, cash),
    })),
    page,
    pageSize,
    totalRows,
    totalPages,
    totalCents: input.metric === 'abv' || input.metric === 'partyAbv' || input.metric === 'machineAbv'
      ? average(rows, cash)
      : input.metric === 'cancellationRate' || input.metric === 'partyCancellation' || input.metric === 'machineCancellation'
        ? Math.round(rate(rows.filter((row) => row.status === 'CANCELLED').length, rows.length) * 1000)
        : input.metric === 'utilization'
          ? rows.reduce((sum, row) => sum + row.durationMinutes, 0)
          : input.metric === 'package' || input.metric === 'venueBookings'
            ? rows.reduce((sum, row) => sum + recordAmount(input.metric, row, cash), 0)
            : totalRows,
  };
}

export function resolveOverviewWindow(input: {
  preset: Preset;
  from?: string;
  to?: string;
  grain?: Grain;
  timezone: string;
}) {
  return resolveRevenueWindow(input);
}

function summarize(
  bookings: OverviewBooking[],
  cash: Map<string, number>,
  filters: OverviewFilters,
  venues: Map<string, VenueFact>,
  from: Date,
  to: Date,
  fallbackZone: string,
) {
  void cash;
  const scoped = bookings.filter((row) => matchesScope(row, filters));
  const paidVisit = scoped.filter((row) => isPaidBooking(row) && inVisitWindow(row, from, to, venues, fallbackZone));
  const paidCreated = scoped.filter((row) => isPaidBooking(row) && inCreatedWindow(row, from, to));
  const unpaid = scoped.filter((row) => !isPaidBooking(row) && inVisitWindow(row, from, to, venues, fallbackZone)
    && (row.status === 'PENDING_PAYMENT' || row.status === 'PAYMENT_FAILED' || row.status === 'EXPIRED'));
  return { paidVisit, paidCreated, unpaid };
}

function matchesScope(booking: OverviewBooking, filters: OverviewFilters): boolean {
  if (filters.venueId && booking.venueId !== filters.venueId) return false;
  if (filters.kind === 'PARTY' && !booking.venueId) return false;
  if (filters.kind === 'MACHINE' && booking.venueId) return false;
  if (filters.status && booking.status !== filters.status) return false;
  if (filters.paymentStatus && booking.paymentStatus !== filters.paymentStatus) return false;
  return true;
}

function zoneFor(booking: OverviewBooking, venues: Map<string, VenueFact>, fallback: string): string {
  if (booking.venueId) return venues.get(booking.venueId)?.timezone || fallback;
  return machineZone;
}

function inVisitWindow(booking: OverviewBooking, from: Date, to: Date, venues: Map<string, VenueFact>, fallback: string): boolean {
  void venues;
  void fallback;
  const start = new Date(booking.startAt);
  return start >= from && start < to;
}

function inCreatedWindow(booking: OverviewBooking, from: Date, to: Date): boolean {
  const created = new Date(booking.createdAt);
  return created >= from && created < to;
}

function refunded(booking: OverviewBooking, cash: Map<string, number>): boolean {
  return (cash.get(booking.id) ?? booking.amountCents) < booking.amountCents;
}

function average(rows: OverviewBooking[], cash: Map<string, number>): number {
  if (rows.length === 0) return 0;
  return Math.round(rows.reduce((sum, row) => sum + (cash.get(row.id) ?? 0), 0) / rows.length);
}

function rate(part: number, total: number): number {
  if (total === 0) return 0;
  return part / total;
}

function series(
  rows: OverviewBooking[],
  from: Date,
  to: Date,
  grain: Grain,
  timezone: string,
  venues: Map<string, VenueFact>,
) {
  const buckets = bucketKeys(from, to, grain, timezone).map((bucket) => ({
    bucket, total: 0, party: 0, machine: 0, cancelled: 0,
  }));
  const index = new Map(buckets.map((row) => [row.bucket, row]));
  for (const booking of rows) {
    const point = index.get(bucketFor(booking, grain, venues, timezone));
    if (!point) continue;
    point.total += 1;
    if (booking.venueId) point.party += 1;
    else point.machine += 1;
    if (booking.status === 'CANCELLED') point.cancelled += 1;
  }
  return buckets;
}

function cancelSeries(
  rows: OverviewBooking[],
  from: Date,
  to: Date,
  grain: Grain,
  timezone: string,
  venues: Map<string, VenueFact>,
) {
  return series(rows, from, to, grain, timezone, venues).map((row) => ({
    bucket: row.bucket,
    cancelled: row.cancelled,
    total: row.total,
    rate: rate(row.cancelled, row.total),
  }));
}

function abvSeries(
  rows: OverviewBooking[],
  cash: Map<string, number>,
  from: Date,
  to: Date,
  grain: Grain,
  timezone: string,
  venues: Map<string, VenueFact>,
) {
  const buckets = bucketKeys(from, to, grain, timezone).map((bucket) => ({ bucket, cents: 0, count: 0 }));
  const index = new Map(buckets.map((row) => [row.bucket, row]));
  for (const booking of rows) {
    const point = index.get(bucketFor(booking, grain, venues, timezone));
    if (!point) continue;
    point.cents += cash.get(booking.id) ?? 0;
    point.count += 1;
  }
  return buckets.map((row) => ({ bucket: row.bucket, cents: row.count ? Math.round(row.cents / row.count) : 0 }));
}

function bucketFor(booking: OverviewBooking, grain: Grain, venues: Map<string, VenueFact>, fallback: string): string {
  const zone = zoneFor(booking, venues, fallback);
  const ymd = zonedYmd(new Date(booking.startAt), zone);
  if (grain === 'day') return ymd;
  if (grain === 'week') return startOfWeek(ymd);
  if (grain === 'month') return ymd.slice(0, 7);
  return ymd.slice(0, 4);
}

function startOfWeek(ymd: string): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  const weekday = date.getUTCDay();
  const back = weekday === 0 ? 6 : weekday - 1;
  date.setUTCDate(date.getUTCDate() - back);
  return date.toISOString().slice(0, 10);
}

function packageSales(
  rows: OverviewBooking[],
  cash: Map<string, number>,
  packages: PackageFact[],
  filters: OverviewFilters,
) {
  const party = rows.filter((row) => row.venueId && row.packageCode);
  const grouped = new Map<string, { venueId: string; packageCode: string; bookings: number; packageCents: number; guests: number; netCents: number }>();
  for (const booking of party) {
    const key = `${booking.venueId}:${booking.packageCode}`;
    const current = grouped.get(key) ?? {
      venueId: booking.venueId as string,
      packageCode: booking.packageCode as string,
      bookings: 0,
      packageCents: 0,
      guests: 0,
      netCents: 0,
    };
    current.bookings += 1;
    current.packageCents += booking.packageCents;
    current.guests += booking.guestCount ?? 0;
    current.netCents += cash.get(booking.id) ?? 0;
    grouped.set(key, current);
  }
  const catalog = packages.filter((row) => row.active && (!filters.venueId || row.venueId === filters.venueId));
  for (const item of catalog) {
    const key = `${item.venueId}:${item.code}`;
    if (!grouped.has(key)) {
      grouped.set(key, { venueId: item.venueId, packageCode: item.code, bookings: 0, packageCents: 0, guests: 0, netCents: 0 });
    }
  }
  const names = new Map(packages.map((row) => [`${row.venueId}:${row.code}`, row.name]));
  const list = [...grouped.values()].map((row) => ({
    venueId: row.venueId,
    packageCode: row.packageCode,
    currentName: names.get(`${row.venueId}:${row.packageCode}`) ?? row.packageCode,
    bookings: row.bookings,
    packageCents: row.packageCents,
    averageGuests: row.bookings ? Math.round((row.guests / row.bookings) * 10) / 10 : 0,
    averageValueCents: row.bookings ? Math.round(row.netCents / row.bookings) : 0,
  })).sort((left, right) => right.bookings - left.bookings || left.packageCode.localeCompare(right.packageCode));
  const sold = list.filter((row) => row.bookings > 0);
  return {
    rows: list,
    mostPopular: sold[0] ?? null,
    leastPopular: [...list].sort((left, right) => left.bookings - right.bookings || left.packageCode.localeCompare(right.packageCode))[0] ?? null,
  };
}

function venuePerformance(
  rows: OverviewBooking[],
  cash: Map<string, number>,
  venues: Map<string, VenueFact>,
  venueId: string | null,
) {
  const party = rows.filter((row) => row.venueId);
  const grouped = new Map<string, OverviewBooking[]>();
  for (const booking of party) {
    const list = grouped.get(booking.venueId as string) ?? [];
    list.push(booking);
    grouped.set(booking.venueId as string, list);
  }
  const cashTotal = [...grouped.values()].reduce((sum, list) => sum + list.reduce((inner, row) => inner + (cash.get(row.id) ?? 0), 0), 0);
  const active = [...venues.values()].filter((venue) => !venueId || venue.id === venueId).map((venue) => {
    const list = grouped.get(venue.id) ?? [];
    const netCents = list.reduce((sum, row) => sum + (cash.get(row.id) ?? 0), 0);
    const cancelled = list.filter((row) => row.status === 'CANCELLED').length;
    return {
      venueId: venue.id,
      name: venue.name,
      bookings: list.length,
      netCents,
      averageValueCents: list.length ? Math.round(netCents / list.length) : 0,
      cancellationRate: rate(cancelled, list.length),
      contribution: cashTotal ? netCents / cashTotal : 0,
    };
  });
  const withCash = active.filter((row) => row.netCents !== 0 || row.bookings > 0).sort((left, right) => right.netCents - left.netCents);
  return {
    rows: active.sort((left, right) => right.netCents - left.netCents || left.name.localeCompare(right.name)),
    top: withCash[0] ?? null,
    lowest: withCash.length ? withCash[withCash.length - 1] : null,
    inactive: active.filter((row) => row.bookings === 0 && row.netCents === 0).map((row) => row.name),
  };
}

function venueCancel(rows: OverviewBooking[], venues: Map<string, VenueFact>) {
  const grouped = new Map<string, OverviewBooking[]>();
  for (const booking of rows.filter((row) => row.venueId)) {
    const list = grouped.get(booking.venueId as string) ?? [];
    list.push(booking);
    grouped.set(booking.venueId as string, list);
  }
  return [...grouped.entries()].map(([venueId, list]) => ({
    venueId,
    name: venues.get(venueId)?.name ?? 'Unknown venue',
    rate: rate(list.filter((row) => row.status === 'CANCELLED').length, list.length),
    cancelled: list.filter((row) => row.status === 'CANCELLED').length,
    total: list.length,
  }));
}

function reasonCounts(rows: OverviewBooking[], cancellations: CancellationFact[]) {
  const cancelled = new Set(rows.filter((row) => row.status === 'CANCELLED').map((row) => row.id));
  const counts = new Map<string, number>();
  for (const row of cancellations) {
    if (!cancelled.has(row.bookingId) || (row.status !== 'APPLIED' && row.status !== 'REQUESTED')) continue;
    counts.set(row.reasonCode, (counts.get(row.reasonCode) ?? 0) + 1);
  }
  const recorded = [...counts.values()].reduce((sum, value) => sum + value, 0);
  return {
    rows: [...counts.entries()].map(([reason, count]) => ({ reason, count })),
    withoutReason: Math.max(0, cancelled.size - recorded),
  };
}

function machineUtilization(
  bookings: OverviewBooking[],
  machines: MachineFact[],
  downtime: DowntimeFact[],
  filters: OverviewFilters,
  from: Date,
  to: Date,
  grain: Grain,
  timezone: string,
) {
  if (filters.venueId || filters.kind === 'PARTY') {
    return {
      available: false,
      reason: 'Machine utilization is overall only. Machines are not assigned to a venue.',
      percent: null as number | null,
      bookedMinutes: 0,
      availableMinutes: 0,
      machines: [] as Array<{ machineId: string; name: string; bookedMinutes: number; availableMinutes: number; percent: number | null; bookings: number }>,
      series: [] as Array<{ bucket: string; percent: number | null; bookedMinutes: number }>,
    };
  }
  const active = machines.filter((row) => row.status === 'ACTIVE');
  const booked = bookings.filter((row) => !row.venueId && (row.status === 'CONFIRMED' || row.status === 'COMPLETED')
    && (!filters.status || row.status === filters.status)
    && (!filters.paymentStatus || row.paymentStatus === filters.paymentStatus));
  const days = eachDay(from, to);
  let availableMinutes = 0;
  const byMachine = new Map(active.map((machine) => [machine.id, { machineId: machine.id, name: machine.name, bookedMinutes: 0, availableMinutes: 0, bookings: 0 }]));
  for (const day of days) {
    const window = operatingWindow(day);
    for (const machine of active) {
      const open = Math.max(0, (Math.min(window.end, to.getTime()) - Math.max(window.start, from.getTime())) / 60000);
      const down = downtime
        .filter((row) => row.machineId === machine.id)
        .reduce((sum, row) => sum + overlapMinutes(window.start, window.end, new Date(row.startsAt).getTime(), new Date(row.endsAt).getTime(), from.getTime(), to.getTime()), 0);
      const minutes = Math.max(0, open - down);
      availableMinutes += minutes;
      const current = byMachine.get(machine.id);
      if (current) current.availableMinutes += minutes;
    }
  }
  let bookedMinutes = 0;
  for (const booking of booked) {
    const start = new Date(booking.startAt).getTime();
    const end = start + booking.durationMinutes * 60000;
    const minutes = overlapMinutes(start, end, from.getTime(), to.getTime(), from.getTime(), to.getTime());
    bookedMinutes += minutes;
    const current = booking.machineId ? byMachine.get(booking.machineId) : undefined;
    if (current) {
      current.bookedMinutes += minutes;
      current.bookings += 1;
    }
  }
  const seriesPoints = bucketKeys(from, to, grain, timezone).map((bucket) => {
    const window = bucketWindow(bucket, grain, timezone);
    const clipFrom = Math.max(window.start, from.getTime());
    const clipTo = Math.min(window.end, to.getTime());
    let bucketBooked = 0;
    let bucketAvailable = 0;
    for (const booking of booked) {
      const start = new Date(booking.startAt).getTime();
      const end = start + booking.durationMinutes * 60000;
      bucketBooked += overlapMinutes(start, end, clipFrom, clipTo, clipFrom, clipTo);
    }
    for (const day of eachDay(new Date(clipFrom), new Date(clipTo))) {
      const operating = operatingWindow(day);
      for (const machine of active) {
        const open = Math.max(0, (Math.min(operating.end, clipTo) - Math.max(operating.start, clipFrom)) / 60000);
        const down = downtime
          .filter((row) => row.machineId === machine.id)
          .reduce((sum, row) => sum + overlapMinutes(operating.start, operating.end, new Date(row.startsAt).getTime(), new Date(row.endsAt).getTime(), clipFrom, clipTo), 0);
        bucketAvailable += Math.max(0, open - down);
      }
    }
    return {
      bucket,
      bookedMinutes: bucketBooked,
      percent: bucketAvailable ? bucketBooked / bucketAvailable : null,
    };
  });
  return {
    available: true,
    reason: null as string | null,
    percent: availableMinutes ? bookedMinutes / availableMinutes : null,
    bookedMinutes,
    availableMinutes,
    machines: [...byMachine.values()].map((row) => ({
      ...row,
      percent: row.availableMinutes ? row.bookedMinutes / row.availableMinutes : null,
    })).sort((left, right) => right.bookedMinutes - left.bookedMinutes || left.name.localeCompare(right.name)),
    series: seriesPoints,
  };
}

function peakDemand(rows: OverviewBooking[], venues: Map<string, VenueFact>, fallback: string) {
  const hours = new Map<number, number>();
  const heatmap = new Map<string, number>();
  let weekday = 0;
  let weekend = 0;
  let party = 0;
  let machine = 0;
  for (const booking of rows) {
    const zone = zoneFor(booking, venues, fallback);
    const parts = zonedParts(new Date(booking.startAt), zone);
    hours.set(parts.hour, (hours.get(parts.hour) ?? 0) + 1);
    const key = `${parts.weekday}-${parts.hour}`;
    heatmap.set(key, (heatmap.get(key) ?? 0) + 1);
    if (parts.weekday === 0 || parts.weekday === 6) weekend += 1;
    else weekday += 1;
    if (booking.venueId) party += 1;
    else machine += 1;
  }
  const hourRows = [...hours.entries()].map(([hour, count]) => ({ hour, count })).sort((left, right) => left.hour - right.hour);
  const peak = [...hourRows].sort((left, right) => right.count - left.count || left.hour - right.hour)[0] ?? null;
  return {
    peakHour: peak?.hour ?? null,
    hours: hourRows,
    weekday,
    weekend,
    party,
    machine,
    heatmap: [...heatmap.entries()].map(([key, count]) => {
      const [day, hour] = key.split('-').map(Number);
      return { weekday: day, hour, count };
    }),
  };
}

function selectRecords(
  current: { paidVisit: OverviewBooking[]; paidCreated: OverviewBooking[]; unpaid: OverviewBooking[] },
  input: {
    metric: BookingRecordMetric;
    packageCode?: string;
    scopeVenueId?: string;
    hour?: number;
    weekday?: number;
    timezone: string;
    venues: VenueFact[];
    cancellations: CancellationFact[];
    from: Date;
    to: Date;
  },
  cash: Map<string, number>,
  venues: Map<string, VenueFact>,
) {
  const visit = current.paidVisit;
  if (input.metric === 'totalBookings' || input.metric === 'abv' || input.metric === 'cancellationRate' || input.metric === 'peak') {
    return visit.filter((row) => matchesPeak(row, input, venues));
  }
  if (input.metric === 'weekdayVisits' || input.metric === 'weekendVisits') {
    return visit.filter((row) => {
      const weekday = zonedParts(new Date(row.startAt), zoneFor(row, venues, input.timezone)).weekday;
      const weekend = weekday === 0 || weekday === 6;
      return input.metric === 'weekendVisits' ? weekend : !weekend;
    });
  }
  if (input.metric === 'partyBookings' || input.metric === 'partyAbv' || input.metric === 'partyCancellation') return visit.filter((row) => row.venueId);
  if (input.metric === 'machineBookings' || input.metric === 'machineAbv' || input.metric === 'machineCancellation') return visit.filter((row) => !row.venueId);
  if (input.metric === 'newBookings') return current.paidCreated;
  if (input.metric === 'cancelledBookings' || input.metric === 'refundCancellations') {
    return visit.filter((row) => row.status === 'CANCELLED' && (input.metric !== 'refundCancellations' || refunded(row, cash)));
  }
  if (input.metric === 'confirmedBookings') return visit.filter((row) => row.status === 'CONFIRMED');
  if (input.metric === 'completedBookings') return visit.filter((row) => row.status === 'COMPLETED');
  if (input.metric === 'unpaidPending') return current.unpaid.filter((row) => row.status === 'PENDING_PAYMENT');
  if (input.metric === 'unpaidFailed') return current.unpaid.filter((row) => row.status === 'PAYMENT_FAILED');
  if (input.metric === 'unpaidExpired') return current.unpaid.filter((row) => row.status === 'EXPIRED');
  if (input.metric === 'pendingCancellations') {
    const ids = new Set(input.cancellations.filter((row) => {
      const created = new Date(row.createdAt);
      return row.status === 'REQUESTED' && created >= input.from && created < input.to;
    }).map((row) => row.bookingId));
    return [...visit, ...current.unpaid].filter((row) => ids.has(row.id));
  }
  if (input.metric === 'package') return visit.filter((row) => row.packageCode === input.packageCode && (!input.scopeVenueId || row.venueId === input.scopeVenueId));
  if (input.metric === 'venueBookings') return visit.filter((row) => row.venueId === input.scopeVenueId);
  if (input.metric === 'utilization') return visit.filter((row) => !row.venueId && (row.status === 'CONFIRMED' || row.status === 'COMPLETED'));
  return visit;
}

function matchesPeak(
  booking: OverviewBooking,
  input: { hour?: number; weekday?: number; timezone: string },
  venues: Map<string, VenueFact>,
) {
  if (input.hour == null && input.weekday == null) return true;
  const parts = zonedParts(new Date(booking.startAt), zoneFor(booking, venues, input.timezone));
  if (input.hour != null && parts.hour !== input.hour) return false;
  if (input.weekday != null && parts.weekday !== input.weekday) return false;
  return true;
}

function recordAmount(metric: BookingRecordMetric, booking: OverviewBooking, cash: Map<string, number>): number {
  if (metric === 'package') return booking.packageCents;
  if (metric === 'utilization') return booking.durationMinutes;
  if (metric === 'abv' || metric === 'partyAbv' || metric === 'machineAbv' || metric === 'venueBookings') return cash.get(booking.id) ?? 0;
  return 1;
}

function operatingWindow(ymd: string) {
  return {
    start: zonedClock(ymd, machineOpen, machineZone).getTime(),
    end: zonedClock(ymd, machineClose, machineZone).getTime(),
  };
}

function bucketWindow(bucket: string, grain: Grain, timezone: string) {
  if (grain === 'day') {
    const start = zonedClock(bucket, '00:00', timezone).getTime();
    return { start, end: start + 24 * 60 * 60000 };
  }
  if (grain === 'week') {
    const start = zonedClock(bucket, '00:00', timezone).getTime();
    return { start, end: start + 7 * 24 * 60 * 60000 };
  }
  if (grain === 'month') {
    const year = Number(bucket.slice(0, 4));
    const month = Number(bucket.slice(5, 7));
    const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    return {
      start: zonedClock(`${bucket}-01`, '00:00', timezone).getTime(),
      end: zonedClock(next, '00:00', timezone).getTime(),
    };
  }
  const start = zonedClock(`${bucket}-01-01`, '00:00', timezone).getTime();
  return { start, end: zonedClock(`${Number(bucket) + 1}-01-01`, '00:00', timezone).getTime() };
}

function eachDay(from: Date, to: Date): string[] {
  const days: string[] = [];
  let cursor = zonedYmd(from, machineZone);
  const end = zonedYmd(new Date(to.getTime() - 1), machineZone);
  while (cursor <= end) {
    days.push(cursor);
    const next = new Date(`${cursor}T00:00:00.000Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    cursor = next.toISOString().slice(0, 10);
    if (days.length > 400) break;
  }
  return days;
}

function overlapMinutes(start: number, end: number, clipStart: number, clipEnd: number, rangeStart: number, rangeEnd: number): number {
  const from = Math.max(start, clipStart, rangeStart);
  const to = Math.min(end, clipEnd, rangeEnd);
  return Math.max(0, (to - from) / 60000);
}

function zonedClock(ymd: string, clock: string, timezone: string): Date {
  const desired = Date.parse(`${ymd}T${clock}:00.000Z`);
  let utc = desired;
  for (let i = 0; i < 4; i += 1) {
    const parts = zonedParts(new Date(utc), timezone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0);
    utc += desired - asUtc;
  }
  return new Date(utc);
}

function zonedParts(at: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(at);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '0';
  const weekdayName = read('weekday');
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekdayName);
  return {
    year: Number(read('year')),
    month: Number(read('month')),
    day: Number(read('day')),
    hour: Number(read('hour')),
    minute: Number(read('minute')),
    weekday: weekday < 0 ? 0 : weekday,
  };
}
