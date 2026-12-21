export type ReceiptLine = {
  name: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
};

export type ReceiptParty = {
  name: string;
  email: string;
};

export type ReceiptVenue = {
  name: string;
  mall: string;
  address: string;
  city: string;
  phone: string;
};

export type ReceiptSnapshot = {
  bookingNumber: string;
  bookingId: string;
  startAt: string;
  durationMinutes: number;
  guestCount: number | null;
  packageCode: string | null;
  machineName: string | null;
  billTo: ReceiptParty;
  venue: ReceiptVenue | null;
  lines: ReceiptLine[];
  promotionName: string | null;
  promotionCents: number;
  couponCode: string | null;
  couponCents: number;
  loyaltyPoints: number;
  loyaltyCents: number;
  packageCents: number;
  bookingAmountCents: number;
  collectedCents: number;
  currency: string;
  method: 'SIMULATED' | 'RAZORPAY' | null;
  reference: string | null;
  purpose: 'BOOKING' | 'RESCHEDULE' | null;
  relatedDocumentNumber: string | null;
  refundReason: string | null;
  tax: ReceiptTax | null;
};

export type ReceiptTax = {
  mode: 'EXCLUSIVE' | 'INCLUSIVE';
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  payablePaise: number;
  intraState: boolean;
  gstRateBps?: number;
  cgstRateBps?: number;
  sgstRateBps?: number;
  igstRateBps?: number;
};

export class SnapshotError extends Error {
  constructor(
    readonly code: 'AMOUNT_MISMATCH' | 'BILL_TO_MISSING' | 'VENUE_MISSING' | 'PAYMENT_UNAVAILABLE',
    message: string,
  ) {
    super(message);
  }
}

export type AssembleSnapshotInput = {
  bookingNumber: string;
  bookingId: string;
  startAt: string;
  durationMinutes: number;
  guestCount: number | null;
  packageCode: string | null;
  machineName: string | null;
  venueId: string | null;
  billTo: ReceiptParty;
  venue: ReceiptVenue | null;
  addons: ReceiptLine[];
  promotionName: string | null;
  promotionCents: number;
  couponCode: string | null;
  couponCents: number;
  loyaltyPoints: number;
  loyaltyCents: number;
  packageCents: number;
  bookingAmountCents: number;
  collectedCents: number;
  currency: string;
  method: 'SIMULATED' | 'RAZORPAY' | null;
  reference: string | null;
  purpose: 'BOOKING' | 'RESCHEDULE' | null;
  kind: 'BILL' | 'CREDIT_NOTE';
  relatedDocumentNumber: string | null;
  refundReason: string | null;
  strict: boolean;
  tax?: ReceiptTax | null;
};

export function bookingCollectedCents(input: {
  packageCents: number;
  addonCents: number;
  promotionCents: number;
  couponCents: number;
  loyaltyCents: number;
}): number {
  return input.packageCents + input.addonCents - input.promotionCents - input.couponCents - input.loyaltyCents;
}

export function assembleSnapshot(input: AssembleSnapshotInput): ReceiptSnapshot {
  const name = input.billTo.name.trim();
  const email = input.billTo.email.trim();
  if (!name || !email) {
    throw new SnapshotError('BILL_TO_MISSING', 'Customer name and email are required');
  }
  if (input.venueId && !input.venue?.name.trim()) {
    throw new SnapshotError('VENUE_MISSING', 'Venue details are required');
  }
  const addonCents = input.addons.reduce((sum, line) => sum + line.totalCents, 0);
  const expected = bookingCollectedCents({
    packageCents: input.packageCents,
    addonCents,
    promotionCents: input.promotionCents,
    couponCents: input.couponCents,
    loyaltyCents: input.loyaltyCents,
  });
  const expectedCollected = input.tax ? input.tax.payablePaise : expected;
  const checkAmount = input.strict && input.kind === 'BILL' && input.purpose !== 'RESCHEDULE' && input.packageCents > 0;
  if (checkAmount && expectedCollected !== input.collectedCents) {
    throw new SnapshotError('AMOUNT_MISMATCH', 'Collected amount does not match the booking');
  }
  const lines: ReceiptLine[] = [];
  if (input.packageCents > 0) {
    lines.push({
      name: input.packageCode?.trim() || 'Package',
      quantity: 1,
      unitCents: input.packageCents,
      totalCents: input.packageCents,
    });
  } else {
    lines.push({
      name: input.machineName?.trim() || 'Machine slot',
      quantity: 1,
      unitCents: input.collectedCents,
      totalCents: input.collectedCents,
    });
  }
  lines.push(...input.addons.map((line) => ({ ...line })));
  return {
    bookingNumber: input.bookingNumber,
    bookingId: input.bookingId,
    startAt: input.startAt,
    durationMinutes: input.durationMinutes,
    guestCount: input.guestCount,
    packageCode: input.packageCode,
    machineName: input.machineName,
    billTo: { name, email },
    venue: input.venue ? { ...input.venue } : null,
    lines,
    promotionName: input.promotionCents > 0 ? (input.promotionName?.trim() || 'Promotion') : null,
    promotionCents: input.promotionCents,
    couponCode: input.couponCents > 0 ? input.couponCode : null,
    couponCents: input.couponCents,
    loyaltyPoints: input.loyaltyPoints,
    loyaltyCents: input.loyaltyCents,
    packageCents: input.packageCents,
    bookingAmountCents: input.bookingAmountCents,
    collectedCents: input.collectedCents,
    currency: input.currency.trim(),
    method: input.method,
    reference: input.reference,
    purpose: input.purpose,
    relatedDocumentNumber: input.relatedDocumentNumber,
    refundReason: input.refundReason,
    tax: input.tax ?? null,
  };
}

export function readStoredSnapshot(value: unknown): ReceiptSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<ReceiptSnapshot>;
  if (typeof row.bookingNumber !== 'string' || typeof row.bookingId !== 'string') return null;
  if (!row.billTo || typeof row.billTo.name !== 'string' || typeof row.billTo.email !== 'string') return null;
  if (!Array.isArray(row.lines) || typeof row.collectedCents !== 'number') return null;
  return row as ReceiptSnapshot;
}

export function formatRupees(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const rupees = Math.floor(abs / 100).toLocaleString('en-IN');
  const paise = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}Rs ${rupees}.${paise}`;
}

export function refundReasonLabel(reason: string | null): string {
  if (!reason) return 'Refund';
  const head = reason.split(':')[0]?.trim().toUpperCase();
  if (head === 'CANCELLATION') return 'Cancellation';
  if (head === 'RESCHEDULE') return 'Reschedule';
  return reason.trim() || 'Refund';
}
