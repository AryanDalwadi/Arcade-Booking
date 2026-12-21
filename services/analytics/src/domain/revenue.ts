export type Grain = 'day' | 'week' | 'month' | 'year';
export type Preset = 'today' | 'yesterday' | 'last7' | 'last30' | 'week' | 'month' | 'previousMonth' | 'year' | 'custom';
export type TaxMode = 'EXCLUSIVE' | 'INCLUSIVE';

export type TaxSplit = {
  mode: TaxMode;
  payablePaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  intraState: boolean;
};

export type PaymentFact = {
  id: string;
  bookingId: string;
  amountCents: number;
  currency: string;
  provider: string;
  purpose: string;
  capturedAt: string;
  gatewayFeeCents: number | null;
  gatewayTaxCents: number | null;
  gatewayFeeSource: string | null;
};

export type RefundFact = {
  id: string;
  bookingId: string;
  paymentId: string;
  amountCents: number;
  currency: string;
  createdAt: string;
};

export type BookingFact = {
  id: string;
  bookingNumber?: string;
  paymentStatus?: string;
  status: string;
  venueId: string | null;
  machineId: string | null;
  amountCents: number;
  packageCents: number;
  addonCents: number;
  couponDiscountCents: number;
  promotionDiscountCents: number;
  loyaltyDiscountCents: number;
  taxSnapshot: TaxSplit | null;
};

export const revenueMetrics = [
  'netCash', 'grossCash', 'refunds', 'netGst', 'gstReversed', 'netTaxableRevenue', 'taxableCollected',
  'netCgst', 'netSgst', 'netIgst', 'gatewayFee', 'gatewayTax', 'missingGatewayEstimate',
  'party', 'machine', 'confirmed', 'completed', 'cancelled',
  'coupon', 'promotion', 'loyalty', 'listValue', 'venue', 'provider',
] as const;

export type RevenueMetric = typeof revenueMetrics[number];

export type TransactionFilters = {
  metric: RevenueMetric;
  bookingNumber?: string;
  kind?: 'PARTY' | 'MACHINE';
  status?: string;
  provider?: string;
  entry?: 'PAYMENT' | 'REFUND';
  scopeVenueId?: string | null;
  scopeMachines?: boolean;
  page: number;
  pageSize: number;
};

export type TransactionRow = {
  id: string;
  at: string;
  bookingId: string;
  bookingNumber: string;
  kind: 'PARTY' | 'MACHINE';
  status: string;
  entry: 'PAYMENT' | 'REFUND' | 'BOOKING';
  provider: string;
  amountCents: number;
};

export type TransactionPage = {
  metric: RevenueMetric;
  rows: TransactionRow[];
  page: number;
  pageSize: number;
  totalRows: number;
  totalPages: number;
  totalCents: number;
};

export type DocumentFact = {
  paymentId: string | null;
  refundId: string | null;
  amountCents: number;
  tax: TaxSplit | null;
};

export type VenueFact = {
  id: string;
  name: string;
  timezone: string;
};

export type RevenueQuery = {
  from: Date;
  to: Date;
  previousFrom: Date;
  previousTo: Date;
  grain: Grain;
  timezone: string;
  venueId: string | null;
  currency: string;
};

type TaxParts = {
  taxableCents: number;
  cgstCents: number;
  sgstCents: number;
  igstCents: number;
  taxCents: number;
  mode: TaxMode | null;
  allocated: boolean;
  untaxed: boolean;
};

type MoneyBucket = {
  grossCents: number;
  refundCents: number;
  netCents: number;
  gstCollectedCents: number;
  gstReversedCents: number;
  netGstCents: number;
  taxableCollectedCents: number;
  taxableReversedCents: number;
  netTaxableCents: number;
  netTaxableRevenueCents: number;
  cgstCollectedCents: number;
  cgstReversedCents: number;
  netCgstCents: number;
  sgstCollectedCents: number;
  sgstReversedCents: number;
  netSgstCents: number;
  igstCollectedCents: number;
  igstReversedCents: number;
  netIgstCents: number;
};

export type RevenueReport = MoneyBucket & {
  currency: string;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  timezone: string;
  grain: Grain;
  venueId: string | null;
  machineRevenueExcluded: boolean;
  untaxedPaymentCount: number;
  exclusivePaymentCount: number;
  inclusivePaymentCount: number;
  allocatedFromCurrentSnapshotCount: number;
  gatewayFeeEstimateCents: number;
  gatewayTaxEstimateCents: number;
  paymentsMissingGatewayEstimate: number;
  previous: {
    netCents: number;
    netGstCents: number;
    netTaxableRevenueCents: number;
  };
  byKind: Array<{ kind: 'PARTY' | 'MACHINE'; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  byStatus: Array<{ status: 'CONFIRMED' | 'COMPLETED' | 'CANCELLED'; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  byVenue: Array<{ venueId: string | null; name: string; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  byProvider: Array<{ provider: string; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  discounts: {
    couponCents: number;
    promotionCents: number;
    loyaltyCents: number;
    listValueCents: number;
  };
  series: Array<{ bucket: string; grossCents: number; refundCents: number; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  otherCurrencies: string[];
};

const grainLimit: Record<Grain, number> = { day: 366, week: 104, month: 60, year: 10 };

export function readTaxSplit(value: unknown): TaxSplit | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const source = row.tax && typeof row.tax === 'object' ? row.tax as Record<string, unknown> : row;
  if (source.mode !== 'EXCLUSIVE' && source.mode !== 'INCLUSIVE') return null;
  const numbers = ['payablePaise', 'taxablePaise', 'cgstPaise', 'sgstPaise', 'igstPaise', 'taxPaise'] as const;
  if (numbers.some((key) => typeof source[key] !== 'number')) return null;
  return {
    mode: source.mode,
    payablePaise: source.payablePaise as number,
    taxablePaise: source.taxablePaise as number,
    cgstPaise: source.cgstPaise as number,
    sgstPaise: source.sgstPaise as number,
    igstPaise: source.igstPaise as number,
    taxPaise: source.taxPaise as number,
    intraState: source.intraState === true,
  };
}

export function assembleRevenue(input: {
  query: RevenueQuery;
  payments: PaymentFact[];
  refunds: RefundFact[];
  bookings: BookingFact[];
  documents: DocumentFact[];
  venues: VenueFact[];
}): RevenueReport {
  const bookings = new Map(input.bookings.map((row) => [row.id, row]));
  const venues = new Map(input.venues.map((row) => [row.id, row]));
  const billTax = new Map(input.documents.filter((row) => row.paymentId).map((row) => [row.paymentId as string, row]));
  const creditTax = new Map(input.documents.filter((row) => row.refundId).map((row) => [row.refundId as string, row]));
  const currencies = [...new Set([
    ...input.payments.map((row) => row.currency.trim()),
    ...input.refunds.map((row) => row.currency.trim()),
  ])].filter(Boolean).sort();
  const currency = currencies.includes(input.query.currency) ? input.query.currency : (currencies[0] ?? input.query.currency);

  const current = summarizeWindow({
    ...input,
    bookings,
    venues,
    billTax,
    creditTax,
    currency,
    from: input.query.from,
    to: input.query.to,
    grain: input.query.grain,
    timezone: input.query.timezone,
    venueId: input.query.venueId,
  });
  const previous = summarizeWindow({
    ...input,
    bookings,
    venues,
    billTax,
    creditTax,
    currency,
    from: input.query.previousFrom,
    to: input.query.previousTo,
    grain: input.query.grain,
    timezone: input.query.timezone,
    venueId: input.query.venueId,
  });

  return {
    currency,
    from: input.query.from.toISOString(),
    to: input.query.to.toISOString(),
    previousFrom: input.query.previousFrom.toISOString(),
    previousTo: input.query.previousTo.toISOString(),
    timezone: input.query.timezone,
    grain: input.query.grain,
    venueId: input.query.venueId,
    machineRevenueExcluded: Boolean(input.query.venueId),
    ...current.totals,
    untaxedPaymentCount: current.untaxedPaymentCount,
    exclusivePaymentCount: current.exclusivePaymentCount,
    inclusivePaymentCount: current.inclusivePaymentCount,
    allocatedFromCurrentSnapshotCount: current.allocatedFromCurrentSnapshotCount,
    gatewayFeeEstimateCents: current.gatewayFeeEstimateCents,
    gatewayTaxEstimateCents: current.gatewayTaxEstimateCents,
    paymentsMissingGatewayEstimate: current.paymentsMissingGatewayEstimate,
    previous: {
      netCents: previous.totals.netCents,
      netGstCents: previous.totals.netGstCents,
      netTaxableRevenueCents: previous.totals.netTaxableRevenueCents,
    },
    byKind: current.byKind,
    byStatus: current.byStatus,
    byVenue: current.byVenue,
    byProvider: current.byProvider,
    discounts: current.discounts,
    series: current.series,
    otherCurrencies: currencies.filter((item) => item !== currency),
  };
}

function summarizeWindow(input: {
  payments: PaymentFact[];
  refunds: RefundFact[];
  bookings: Map<string, BookingFact>;
  venues: Map<string, VenueFact>;
  billTax: Map<string, DocumentFact>;
  creditTax: Map<string, DocumentFact>;
  currency: string;
  from: Date;
  to: Date;
  grain: Grain;
  timezone: string;
  venueId: string | null;
}) {
  const totals = emptyMoney();
  const kind = new Map<string, MoneyBucket>();
  const status = new Map<string, MoneyBucket>();
  const venue = new Map<string, MoneyBucket & { name: string; venueId: string | null }>();
  const provider = new Map<string, MoneyBucket>();
  const series = new Map<string, { grossCents: number; refundCents: number; gstCollectedCents: number; gstReversedCents: number }>();
  for (const bucket of bucketKeys(input.from, input.to, input.grain, input.timezone)) {
    series.set(bucket, { grossCents: 0, refundCents: 0, gstCollectedCents: 0, gstReversedCents: 0 });
  }

  let untaxedPaymentCount = 0;
  let exclusivePaymentCount = 0;
  let inclusivePaymentCount = 0;
  let allocatedFromCurrentSnapshotCount = 0;
  let gatewayFeeEstimateCents = 0;
  let gatewayTaxEstimateCents = 0;
  let paymentsMissingGatewayEstimate = 0;
  const paidBookingIds = new Set<string>();

  for (const payment of input.payments) {
    if (payment.currency.trim() !== input.currency) continue;
    const captured = new Date(payment.capturedAt);
    if (captured < input.from || captured >= input.to) continue;
    const booking = input.bookings.get(payment.bookingId);
    if (!booking || !inVenue(booking, input.venueId)) continue;
    const tax = taxForPayment(payment, booking, input.billTax.get(payment.id));
    if (tax.untaxed) untaxedPaymentCount += 1;
    if (tax.mode === 'EXCLUSIVE') exclusivePaymentCount += 1;
    if (tax.mode === 'INCLUSIVE') inclusivePaymentCount += 1;
    if (tax.allocated) allocatedFromCurrentSnapshotCount += 1;
    if (payment.gatewayFeeSource === 'ESTIMATE') {
      gatewayFeeEstimateCents += payment.gatewayFeeCents ?? 0;
      gatewayTaxEstimateCents += payment.gatewayTaxCents ?? 0;
    } else {
      paymentsMissingGatewayEstimate += 1;
    }
    if (payment.purpose !== 'RESCHEDULE') paidBookingIds.add(booking.id);
    addPayment(totals, payment.amountCents, tax);
    addPayment(bucket(kind, booking.venueId ? 'PARTY' : 'MACHINE'), payment.amountCents, tax);
    if (booking.status === 'CONFIRMED' || booking.status === 'COMPLETED' || booking.status === 'CANCELLED') {
      addPayment(bucket(status, booking.status), payment.amountCents, tax);
    }
    const venueKey = booking.venueId ?? 'machines';
    const venueRow = venue.get(venueKey) ?? {
      ...emptyMoney(),
      venueId: booking.venueId,
      name: booking.venueId ? (input.venues.get(booking.venueId)?.name ?? 'Unknown venue') : 'Arcade machines (not assigned to a venue)',
    };
    addPayment(venueRow, payment.amountCents, tax);
    venue.set(venueKey, venueRow);
    addPayment(bucket(provider, payment.provider), payment.amountCents, tax);
    const point = series.get(bucketKey(captured, input.grain, input.timezone));
    if (point) {
      point.grossCents += payment.amountCents;
      point.gstCollectedCents += tax.taxCents;
    }
  }

  for (const refund of input.refunds) {
    if (refund.currency.trim() !== input.currency) continue;
    const created = new Date(refund.createdAt);
    if (created < input.from || created >= input.to) continue;
    const booking = input.bookings.get(refund.bookingId);
    if (!booking || !inVenue(booking, input.venueId)) continue;
    const tax = taxForRefund(refund, booking, input.creditTax.get(refund.id));
    addRefund(totals, refund.amountCents, tax);
    addRefund(bucket(kind, booking.venueId ? 'PARTY' : 'MACHINE'), refund.amountCents, tax);
    if (booking.status === 'CONFIRMED' || booking.status === 'COMPLETED' || booking.status === 'CANCELLED') {
      addRefund(bucket(status, booking.status), refund.amountCents, tax);
    }
    const venueKey = booking.venueId ?? 'machines';
    const venueRow = venue.get(venueKey);
    if (venueRow) addRefund(venueRow, refund.amountCents, tax);
    const payment = input.payments.find((row) => row.id === refund.paymentId);
    if (payment) addRefund(bucket(provider, payment.provider), refund.amountCents, tax);
    const point = series.get(bucketKey(created, input.grain, input.timezone));
    if (point) {
      point.refundCents += refund.amountCents;
      point.gstReversedCents += tax.taxCents;
    }
  }

  finish(totals);
  const discounts = { couponCents: 0, promotionCents: 0, loyaltyCents: 0, listValueCents: 0 };
  for (const bookingId of paidBookingIds) {
    const booking = input.bookings.get(bookingId);
    if (!booking) continue;
    discounts.couponCents += booking.couponDiscountCents;
    discounts.promotionCents += booking.promotionDiscountCents;
    discounts.loyaltyCents += booking.loyaltyDiscountCents;
    discounts.listValueCents += listValue(booking);
  }

  return {
    totals,
    untaxedPaymentCount,
    exclusivePaymentCount,
    inclusivePaymentCount,
    allocatedFromCurrentSnapshotCount,
    gatewayFeeEstimateCents,
    gatewayTaxEstimateCents,
    paymentsMissingGatewayEstimate,
    discounts,
    byKind: (['PARTY', 'MACHINE'] as const).map((name) => ({ kind: name, ...pickNet(finish(kind.get(name) ?? emptyMoney())) })),
    byStatus: (['CONFIRMED', 'COMPLETED', 'CANCELLED'] as const).map((name) => ({ status: name, ...pickNet(finish(status.get(name) ?? emptyMoney())) })),
    byVenue: [...venue.values()].map((row) => ({ venueId: row.venueId, name: row.name, ...pickNet(finish(row)) }))
      .sort((left, right) => right.netCents - left.netCents || left.name.localeCompare(right.name)),
    byProvider: [...provider.entries()].map(([name, row]) => ({ provider: name, ...pickNet(finish(row)) }))
      .sort((left, right) => left.provider.localeCompare(right.provider)),
    series: [...series.entries()].map(([bucketName, row]) => {
      const netCents = row.grossCents - row.refundCents;
      const netGstCents = row.gstCollectedCents - row.gstReversedCents;
      return {
        bucket: bucketName,
        grossCents: row.grossCents,
        refundCents: row.refundCents,
        netCents,
        netGstCents,
        netTaxableRevenueCents: netCents - netGstCents,
      };
    }),
  };
}

export function listRevenueTransactions(input: {
  query: RevenueQuery;
  payments: PaymentFact[];
  refunds: RefundFact[];
  bookings: BookingFact[];
  documents: DocumentFact[];
  filters: TransactionFilters;
}): TransactionPage {
  const bookings = new Map(input.bookings.map((row) => [row.id, row]));
  const billTax = new Map(input.documents.filter((row) => row.paymentId).map((row) => [row.paymentId as string, row]));
  const creditTax = new Map(input.documents.filter((row) => row.refundId).map((row) => [row.refundId as string, row]));
  const currencies = [...new Set([
    ...input.payments.map((row) => row.currency.trim()),
    ...input.refunds.map((row) => row.currency.trim()),
  ])].filter(Boolean).sort();
  const currency = currencies.includes(input.query.currency) ? input.query.currency : (currencies[0] ?? input.query.currency);
  const rows = buildTransactionRows({ ...input, query: { ...input.query, currency } }, input.filters.metric, bookings, billTax, creditTax)
    .filter((row) => matchesFilters(row, input.filters))
    .sort((left, right) => right.at.localeCompare(left.at) || right.id.localeCompare(left.id));
  const pageSize = input.filters.pageSize;
  const totalRows = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const page = Math.min(input.filters.page, totalPages);
  const start = (page - 1) * pageSize;
  return {
    metric: input.filters.metric,
    rows: rows.slice(start, start + pageSize),
    page,
    pageSize,
    totalRows,
    totalPages,
    totalCents: rows.reduce((sum, row) => sum + row.amountCents, 0),
  };
}

function buildTransactionRows(
  input: {
    query: RevenueQuery;
    payments: PaymentFact[];
    refunds: RefundFact[];
    filters: TransactionFilters;
  },
  metric: RevenueMetric,
  bookings: Map<string, BookingFact>,
  billTax: Map<string, DocumentFact>,
  creditTax: Map<string, DocumentFact>,
): TransactionRow[] {
  const rows: TransactionRow[] = [];
  const paidBookingIds = new Set<string>();
  const paymentById = new Map(input.payments.map((row) => [row.id, row]));
  const venuesWithPayment = new Set<string>();

  for (const payment of input.payments) {
    if (payment.currency.trim() !== input.query.currency) continue;
    const captured = new Date(payment.capturedAt);
    if (captured < input.query.from || captured >= input.query.to) continue;
    const booking = bookings.get(payment.bookingId);
    if (!booking || !inVenue(booking, input.query.venueId) || !inScope(booking, input.filters)) continue;
    venuesWithPayment.add(booking.venueId ?? 'machines');
    if (payment.purpose !== 'RESCHEDULE') paidBookingIds.add(booking.id);
    const tax = taxForPayment(payment, booking, billTax.get(payment.id));
    const amount = paymentAmount(metric, payment, booking, tax);
    if (amount == null) continue;
    rows.push(rowFrom(payment.id, payment.capturedAt, booking, 'PAYMENT', payment.provider, amount));
  }

  if (metricUsesRefunds(metric)) {
    for (const refund of input.refunds) {
      if (refund.currency.trim() !== input.query.currency) continue;
      const created = new Date(refund.createdAt);
      if (created < input.query.from || created >= input.query.to) continue;
      const booking = bookings.get(refund.bookingId);
      if (!booking || !inVenue(booking, input.query.venueId) || !inScope(booking, input.filters)) continue;
      if (!metricAllowsBooking(metric, booking)) continue;
      if (metric === 'venue' && !venuesWithPayment.has(booking.venueId ?? 'machines')) continue;
      const original = paymentById.get(refund.paymentId);
      if (metric === 'provider' && !original) continue;
      const tax = taxForRefund(refund, booking, creditTax.get(refund.id));
      const amount = refundAmount(metric, refund, tax);
      if (amount == null) continue;
      rows.push(rowFrom(refund.id, refund.createdAt, booking, 'REFUND', original?.provider ?? '', amount));
    }
  }

  if (metric === 'coupon' || metric === 'promotion' || metric === 'loyalty' || metric === 'listValue') {
    for (const bookingId of paidBookingIds) {
      const booking = bookings.get(bookingId);
      if (!booking) continue;
      const payment = input.payments.find((row) => row.bookingId === bookingId && row.purpose !== 'RESCHEDULE' && inWindow(row.capturedAt, input.query));
      if (!payment) continue;
      const amount = metric === 'coupon' ? booking.couponDiscountCents
        : metric === 'promotion' ? booking.promotionDiscountCents
          : metric === 'loyalty' ? booking.loyaltyDiscountCents
            : listValue(booking);
      rows.push(rowFrom(booking.id, payment.capturedAt, booking, 'BOOKING', payment.provider, amount));
    }
  }

  return rows;
}

function paymentAmount(metric: RevenueMetric, payment: PaymentFact, booking: BookingFact, tax: TaxParts): number | null {
  if (metric === 'refunds' || metric === 'gstReversed' || metric === 'coupon' || metric === 'promotion' || metric === 'loyalty' || metric === 'listValue') return null;
  if (metric === 'gatewayFee') return payment.gatewayFeeSource === 'ESTIMATE' ? payment.gatewayFeeCents ?? 0 : null;
  if (metric === 'gatewayTax') return payment.gatewayFeeSource === 'ESTIMATE' ? payment.gatewayTaxCents ?? 0 : null;
  if (metric === 'missingGatewayEstimate') return payment.gatewayFeeSource === 'ESTIMATE' ? null : 1;
  if (!metricAllowsBooking(metric, booking)) return null;
  if (metric === 'grossCash' || metric === 'netCash' || metric === 'party' || metric === 'machine' || metric === 'confirmed' || metric === 'completed' || metric === 'cancelled' || metric === 'venue' || metric === 'provider') {
    return payment.amountCents;
  }
  if (metric === 'taxableCollected') return tax.taxableCents;
  if (metric === 'netGst') return tax.taxCents;
  if (metric === 'netCgst') return tax.cgstCents;
  if (metric === 'netSgst') return tax.sgstCents;
  if (metric === 'netIgst') return tax.igstCents;
  if (metric === 'netTaxableRevenue') return payment.amountCents - tax.taxCents;
  return null;
}

function refundAmount(metric: RevenueMetric, refund: RefundFact, tax: TaxParts): number | null {
  if (metric === 'refunds') return refund.amountCents;
  if (metric === 'gstReversed') return tax.taxCents;
  if (metric === 'grossCash' || metric === 'taxableCollected' || metric === 'gatewayFee' || metric === 'gatewayTax' || metric === 'missingGatewayEstimate') return null;
  if (metric === 'netCash' || metric === 'party' || metric === 'machine' || metric === 'confirmed' || metric === 'completed' || metric === 'cancelled' || metric === 'venue' || metric === 'provider') {
    return -refund.amountCents;
  }
  if (metric === 'netGst') return -tax.taxCents;
  if (metric === 'netCgst') return -tax.cgstCents;
  if (metric === 'netSgst') return -tax.sgstCents;
  if (metric === 'netIgst') return -tax.igstCents;
  if (metric === 'netTaxableRevenue') return -(refund.amountCents - tax.taxCents);
  return null;
}

function metricUsesRefunds(metric: RevenueMetric): boolean {
  return metric !== 'grossCash' && metric !== 'taxableCollected' && metric !== 'gatewayFee' && metric !== 'gatewayTax' && metric !== 'missingGatewayEstimate'
    && metric !== 'coupon' && metric !== 'promotion' && metric !== 'loyalty' && metric !== 'listValue';
}

function metricAllowsBooking(metric: RevenueMetric, booking: BookingFact): boolean {
  if (metric === 'party') return Boolean(booking.venueId);
  if (metric === 'machine') return !booking.venueId;
  if (metric === 'confirmed' || metric === 'completed' || metric === 'cancelled') {
    return booking.status === metric.toUpperCase();
  }
  if (metric === 'venue' || metric === 'provider' || metric === 'netCash' || metric === 'grossCash' || metric === 'netGst' || metric === 'netTaxableRevenue' || metric === 'taxableCollected' || metric === 'netCgst' || metric === 'netSgst' || metric === 'netIgst') {
    return true;
  }
  return true;
}

function inScope(booking: BookingFact, filters: TransactionFilters): boolean {
  if (filters.scopeMachines) return !booking.venueId;
  if (filters.scopeVenueId) return booking.venueId === filters.scopeVenueId;
  return true;
}

function rowFrom(
  id: string,
  at: string,
  booking: BookingFact,
  entry: TransactionRow['entry'],
  provider: string,
  amountCents: number,
): TransactionRow {
  return {
    id,
    at,
    bookingId: booking.id,
    bookingNumber: booking.bookingNumber || booking.id,
    kind: booking.venueId ? 'PARTY' : 'MACHINE',
    status: booking.status,
    entry,
    provider,
    amountCents,
  };
}

function matchesFilters(row: TransactionRow, filters: TransactionFilters): boolean {
  if (filters.bookingNumber && !row.bookingNumber.toLowerCase().includes(filters.bookingNumber.toLowerCase())) return false;
  if (filters.kind && row.kind !== filters.kind) return false;
  if (filters.status && row.status !== filters.status) return false;
  if (filters.provider && row.provider !== filters.provider) return false;
  if (filters.entry && row.entry !== filters.entry) return false;
  return true;
}

function inWindow(at: string, query: RevenueQuery): boolean {
  const time = new Date(at);
  return time >= query.from && time < query.to;
}

function taxForPayment(payment: PaymentFact, booking: BookingFact, document: DocumentFact | undefined): TaxParts {
  if (document?.tax && document.tax.payablePaise === payment.amountCents) return fromSplit(document.tax, false);
  if (booking.taxSnapshot && booking.taxSnapshot.payablePaise === payment.amountCents && payment.purpose !== 'RESCHEDULE') {
    return fromSplit(booking.taxSnapshot, false);
  }
  if (booking.taxSnapshot) return allocate(payment.amountCents, booking.taxSnapshot, booking.amountCents);
  return untaxed(payment.amountCents);
}

function taxForRefund(refund: RefundFact, booking: BookingFact, document: DocumentFact | undefined): TaxParts {
  if (document?.tax && document.tax.payablePaise === refund.amountCents) return fromSplit(document.tax, false);
  if (booking.taxSnapshot) return allocate(refund.amountCents, booking.taxSnapshot, booking.amountCents);
  return untaxed(refund.amountCents);
}

function fromSplit(split: TaxSplit, allocated: boolean): TaxParts {
  return {
    taxableCents: split.taxablePaise,
    cgstCents: split.cgstPaise,
    sgstCents: split.sgstPaise,
    igstCents: split.igstPaise,
    taxCents: split.taxPaise,
    mode: split.mode,
    allocated,
    untaxed: split.taxPaise === 0,
  };
}

function allocate(amount: number, split: TaxSplit, bookingPayable: number): TaxParts {
  const payable = split.payablePaise > 0 ? split.payablePaise : bookingPayable;
  if (payable <= 0 || split.taxPaise === 0 || amount === 0) return untaxed(amount);
  const taxCents = Math.min(amount, Math.round(amount * split.taxPaise / payable));
  const cgstCents = split.intraState ? Math.round(amount * split.cgstPaise / payable) : 0;
  const sgstCents = split.intraState ? taxCents - cgstCents : 0;
  const igstCents = split.intraState ? 0 : taxCents;
  return {
    taxableCents: amount - taxCents,
    cgstCents,
    sgstCents,
    igstCents,
    taxCents,
    mode: split.mode,
    allocated: true,
    untaxed: false,
  };
}

function untaxed(amount: number): TaxParts {
  return { taxableCents: amount, cgstCents: 0, sgstCents: 0, igstCents: 0, taxCents: 0, mode: null, allocated: false, untaxed: true };
}

function listValue(booking: BookingFact): number {
  if (booking.packageCents > 0) return booking.packageCents + booking.addonCents;
  const base = booking.taxSnapshot
    ? (booking.taxSnapshot.mode === 'INCLUSIVE' ? booking.taxSnapshot.payablePaise : booking.taxSnapshot.taxablePaise)
    : booking.amountCents;
  return base + booking.couponDiscountCents + booking.promotionDiscountCents + booking.loyaltyDiscountCents;
}

function inVenue(booking: BookingFact, venueId: string | null): boolean {
  if (!venueId) return true;
  return booking.venueId === venueId;
}

function emptyMoney(): MoneyBucket {
  return {
    grossCents: 0, refundCents: 0, netCents: 0,
    gstCollectedCents: 0, gstReversedCents: 0, netGstCents: 0,
    taxableCollectedCents: 0, taxableReversedCents: 0, netTaxableCents: 0, netTaxableRevenueCents: 0,
    cgstCollectedCents: 0, cgstReversedCents: 0, netCgstCents: 0,
    sgstCollectedCents: 0, sgstReversedCents: 0, netSgstCents: 0,
    igstCollectedCents: 0, igstReversedCents: 0, netIgstCents: 0,
  };
}

function bucket(map: Map<string, MoneyBucket>, key: string): MoneyBucket {
  const current = map.get(key) ?? emptyMoney();
  map.set(key, current);
  return current;
}

function addPayment(target: MoneyBucket, amount: number, tax: TaxParts) {
  target.grossCents += amount;
  target.gstCollectedCents += tax.taxCents;
  target.taxableCollectedCents += tax.taxableCents;
  target.cgstCollectedCents += tax.cgstCents;
  target.sgstCollectedCents += tax.sgstCents;
  target.igstCollectedCents += tax.igstCents;
}

function addRefund(target: MoneyBucket, amount: number, tax: TaxParts) {
  target.refundCents += amount;
  target.gstReversedCents += tax.taxCents;
  target.taxableReversedCents += tax.taxableCents;
  target.cgstReversedCents += tax.cgstCents;
  target.sgstReversedCents += tax.sgstCents;
  target.igstReversedCents += tax.igstCents;
}

function finish(target: MoneyBucket): MoneyBucket {
  target.netCents = target.grossCents - target.refundCents;
  target.netGstCents = target.gstCollectedCents - target.gstReversedCents;
  target.netTaxableCents = target.taxableCollectedCents - target.taxableReversedCents;
  target.netTaxableRevenueCents = target.netCents - target.netGstCents;
  target.netCgstCents = target.cgstCollectedCents - target.cgstReversedCents;
  target.netSgstCents = target.sgstCollectedCents - target.sgstReversedCents;
  target.netIgstCents = target.igstCollectedCents - target.igstReversedCents;
  return target;
}

function pickNet(target: MoneyBucket) {
  return { netCents: target.netCents, netGstCents: target.netGstCents, netTaxableRevenueCents: target.netTaxableRevenueCents };
}

export function resolveRevenueWindow(input: {
  preset: Preset;
  from?: string;
  to?: string;
  grain?: Grain;
  timezone: string;
  now?: Date;
}): { from: Date; to: Date; previousFrom: Date; previousTo: Date; grain: Grain } {
  const now = input.now ?? new Date();
  const today = zonedYmd(now, input.timezone);
  let fromYmd = today;
  let toYmd = addDays(today, 1);
  let previousFromYmd = addDays(today, -1);
  let previousToYmd = today;
  if (input.preset === 'yesterday') {
    fromYmd = addDays(today, -1);
    toYmd = today;
    previousFromYmd = addDays(today, -2);
    previousToYmd = fromYmd;
  } else if (input.preset === 'last7') {
    fromYmd = addDays(today, -6);
    toYmd = addDays(today, 1);
    previousToYmd = fromYmd;
    previousFromYmd = addDays(fromYmd, -7);
  } else if (input.preset === 'last30') {
    fromYmd = addDays(today, -29);
    toYmd = addDays(today, 1);
    previousToYmd = fromYmd;
    previousFromYmd = addDays(fromYmd, -30);
  } else if (input.preset === 'week') {
    fromYmd = startOfWeek(today);
    toYmd = addDays(fromYmd, 7);
    previousFromYmd = addDays(fromYmd, -7);
    previousToYmd = fromYmd;
  } else if (input.preset === 'month') {
    fromYmd = `${today.slice(0, 7)}-01`;
    toYmd = addMonths(fromYmd, 1);
    previousFromYmd = addMonths(fromYmd, -1);
    previousToYmd = fromYmd;
  } else if (input.preset === 'previousMonth') {
    const thisMonth = `${today.slice(0, 7)}-01`;
    fromYmd = addMonths(thisMonth, -1);
    toYmd = thisMonth;
    previousFromYmd = addMonths(fromYmd, -1);
    previousToYmd = fromYmd;
  } else if (input.preset === 'year') {
    fromYmd = `${today.slice(0, 4)}-01-01`;
    toYmd = `${Number(today.slice(0, 4)) + 1}-01-01`;
    previousFromYmd = `${Number(today.slice(0, 4)) - 1}-01-01`;
    previousToYmd = fromYmd;
  } else if (input.preset === 'custom') {
    if (!input.from || !input.to || !/^\d{4}-\d{2}-\d{2}$/.test(input.from) || !/^\d{4}-\d{2}-\d{2}$/.test(input.to) || input.to < input.from) {
      throw new RevenueQueryError('Custom range needs from and to dates');
    }
    fromYmd = input.from;
    toYmd = addDays(input.to, 1);
    const days = dayCount(fromYmd, toYmd);
    previousToYmd = fromYmd;
    previousFromYmd = addDays(fromYmd, -days);
  }
  const grain = input.grain ?? (input.preset === 'year' ? 'month' : 'day');
  const from = zonedStart(fromYmd, input.timezone);
  const to = zonedStart(toYmd, input.timezone);
  const buckets = bucketKeys(from, to, grain, input.timezone);
  if (buckets.length > grainLimit[grain]) throw new RevenueQueryError('That range is too wide for the selected grain');
  return {
    from,
    to,
    previousFrom: zonedStart(previousFromYmd, input.timezone),
    previousTo: zonedStart(previousToYmd, input.timezone),
    grain,
  };
}

export class RevenueQueryError extends Error {}

export function bucketKeys(from: Date, to: Date, grain: Grain, timezone: string): string[] {
  const keys: string[] = [];
  let cursor = zonedYmd(from, timezone);
  const end = zonedYmd(new Date(to.getTime() - 1), timezone);
  while (cursor <= end) {
    const key = bucketKey(zonedStart(cursor, timezone), grain, timezone);
    if (keys[keys.length - 1] !== key) keys.push(key);
    cursor = addDays(cursor, 1);
    if (keys.length > 400) break;
  }
  return keys;
}

function bucketKey(at: Date, grain: Grain, timezone: string): string {
  const ymd = zonedYmd(at, timezone);
  if (grain === 'day') return ymd;
  if (grain === 'week') return startOfWeek(ymd);
  if (grain === 'month') return ymd.slice(0, 7);
  return ymd.slice(0, 4);
}

export function zonedYmd(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

function zonedStart(ymd: string, timezone: string): Date {
  let utc = Date.parse(`${ymd}T00:00:00.000Z`);
  const desired = Date.parse(`${ymd}T00:00:00.000Z`);
  for (let i = 0; i < 4; i += 1) {
    const parts = zonedParts(new Date(utc), timezone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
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
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  return { year: read('year'), month: read('month'), day: read('day'), hour: read('hour'), minute: read('minute'), second: read('second') };
}

function addDays(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function addMonths(ymd: string, months: number): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function startOfWeek(ymd: string): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  const weekday = date.getUTCDay();
  const back = weekday === 0 ? 6 : weekday - 1;
  return addDays(ymd, -back);
}

function dayCount(fromYmd: string, toYmd: string): number {
  return Math.round((Date.parse(`${toYmd}T00:00:00.000Z`) - Date.parse(`${fromYmd}T00:00:00.000Z`)) / 86_400_000);
}
