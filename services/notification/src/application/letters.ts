const ZONE = 'Asia/Kolkata';

export type MailAddon = { name: string; quantity: number };

export type VisitFacts = {
  startAt?: string;
  timeZone?: string;
  durationMinutes?: number;
  packageCode?: string | null;
  guestCount?: number | null;
  venueName?: string;
  addons?: MailAddon[];
};

export function rupees(cents: number, currency = 'INR'): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

export function formatWhen(iso: string, timeZone = ZONE): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function packageLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  return code.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function addonLabel(item: MailAddon): string {
  return item.quantity > 1 ? `${item.name} × ${item.quantity}` : item.name;
}

function sameInstant(left: string, right: string): boolean {
  const a = Date.parse(left);
  const b = Date.parse(right);
  return Number.isFinite(a) && a === b;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
}

export type Letter = { subject: string; text: string; html: string };

function render(subject: string, intro: string, sections: Array<{ title: string; lines: string[] }>, reference: string): Letter {
  const blocks = sections.filter((section) => section.lines.length > 0);
  const text = [
    intro,
    '',
    ...blocks.flatMap((section) => [section.title, ...section.lines, '']),
    'Reference',
    reference,
    '',
    'Thank you,',
    'Arcade',
  ].join('\n');
  const htmlSections = blocks.map((section) => `
    <h2 style="margin:24px 0 8px;font-size:14px;letter-spacing:0.04em;text-transform:uppercase;color:#6b6258;">${escapeHtml(section.title)}</h2>
    ${section.lines.map((line) => `<p style="margin:0 0 6px;font-size:16px;line-height:1.45;color:#1c1917;">${escapeHtml(line)}</p>`).join('')}
  `).join('');
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f6f3ee;font-family:Georgia,serif;">
    <div style="max-width:560px;margin:0 auto;padding:32px 20px;">
      <p style="margin:0 0 8px;font-size:13px;letter-spacing:0.16em;text-transform:uppercase;color:#9a3412;">Arcade</p>
      <p style="margin:0 0 8px;font-size:18px;line-height:1.5;color:#1c1917;">${escapeHtml(intro)}</p>
      ${htmlSections}
      <p style="margin:28px 0 0;font-size:13px;line-height:1.5;color:#78716c;">Reference<br>${escapeHtml(reference)}</p>
      <p style="margin:18px 0 0;font-size:15px;color:#1c1917;">Thank you,<br>Arcade</p>
    </div>
  </body></html>`;
  return { subject, text, html };
}

function visitLines(visit: VisitFacts, whenLabel = 'When'): string[] {
  const zone = visit.timeZone || ZONE;
  const lines: string[] = [];
  if (visit.startAt) lines.push(`${whenLabel}: ${formatWhen(visit.startAt, zone)}`);
  if (visit.venueName) lines.push(`Where: ${visit.venueName}`);
  const pack = packageLabel(visit.packageCode);
  if (pack) lines.push(`Package: ${pack}`);
  if (visit.guestCount != null) lines.push(`Guests: ${visit.guestCount}`);
  if (visit.durationMinutes) lines.push(`Duration: ${visit.durationMinutes} minutes`);
  if (visit.addons?.length) lines.push(`Add-ons: ${visit.addons.map(addonLabel).join(', ')}`);
  return lines;
}

export function receivedLetter(input: { id: string; startAt: string; durationMinutes: number; amountCents: number; currency: string; bookingNumber?: string }): Letter {
  return render(
    'Your Arcade booking is waiting for payment',
    `We have received your booking for ${rupees(input.amountCents, input.currency)}. Complete payment to confirm the visit.`,
    [{ title: 'Visit', lines: visitLines({ startAt: input.startAt, durationMinutes: input.durationMinutes }) }],
    input.bookingNumber || input.id,
  );
}

export function confirmedLetter(input: {
  bookingId: string;
  amountCents: number;
  currency: string;
  purpose?: 'BOOKING' | 'RESCHEDULE';
  startAt?: string;
  durationMinutes?: number;
  packageCode?: string | null;
  guestCount?: number | null;
  bookingNumber?: string;
}): Letter {
  const extra = input.purpose === 'RESCHEDULE';
  return render(
    extra ? 'Your Arcade visit update is confirmed' : 'Your Arcade booking is confirmed',
    extra
      ? `Your extra payment of ${rupees(input.amountCents, input.currency)} is complete. The updated visit stays confirmed.`
      : `Your payment of ${rupees(input.amountCents, input.currency)} is complete. Your visit is confirmed.`,
    [{
      title: 'Your booking',
      lines: visitLines({
        startAt: input.startAt,
        durationMinutes: input.durationMinutes,
        packageCode: input.packageCode,
        guestCount: input.guestCount,
      }),
    }],
    input.bookingNumber || input.bookingId,
  );
}

export function earnedLetter(input: {
  points: number;
  bookingId?: string | null;
  amountCents?: number;
  currency?: string;
  startAt?: string;
  durationMinutes?: number;
  packageCode?: string | null;
  guestCount?: number | null;
}): Letter {
  const booking = visitLines({
    startAt: input.startAt,
    durationMinutes: input.durationMinutes,
    packageCode: input.packageCode,
    guestCount: input.guestCount,
  });
  if (input.amountCents != null && input.amountCents > 0) booking.push(`Total: ${rupees(input.amountCents, input.currency)}`);
  return render(
    'You earned Arcade reward points',
    `You earned ${input.points} reward points from this visit.`,
    [
      { title: 'Your booking', lines: booking },
      { title: 'Rewards', lines: [`Points earned: ${input.points}`] },
    ],
    input.bookingId || 'Rewards',
  );
}

export function tierLetter(input: {
  fromTier: string | null;
  toTier: string;
  points?: number;
  bookingId?: string | null;
  amountCents?: number;
  currency?: string;
  startAt?: string;
  durationMinutes?: number;
  packageCode?: string | null;
  guestCount?: number | null;
}): Letter {
  const changes = [`Your tier is now ${input.toTier}.`];
  if (input.fromTier) changes.push(`Previous tier: ${input.fromTier}.`);
  if (input.points) changes.push(`Points earned on this visit: ${input.points}.`);
  const booking = visitLines({
    startAt: input.startAt,
    durationMinutes: input.durationMinutes,
    packageCode: input.packageCode,
    guestCount: input.guestCount,
  });
  if (input.amountCents != null && input.amountCents > 0) booking.push(`Total: ${rupees(input.amountCents, input.currency)}`);
  return render(
    'Your Arcade rewards tier changed',
    `Your rewards tier is now ${input.toTier}.`,
    [
      { title: 'Rewards', lines: changes },
      { title: 'Your booking', lines: booking },
    ],
    input.bookingId || 'Rewards',
  );
}

export function failedLetter(input: { bookingId: string; amountCents: number; currency: string; bookingNumber?: string }): Letter {
  return render(
    'Your Arcade payment did not go through',
    `The payment of ${rupees(input.amountCents, input.currency)} did not go through. You can try again from My bookings.`,
    [],
    input.bookingNumber || input.bookingId,
  );
}

export function rescheduledLetter(input: {
  bookingId: string;
  fromStartAt: string;
  toStartAt: string;
  fromAmountCents: number;
  toAmountCents: number;
  currency: string;
  timeZone?: string;
  venueName?: string;
  durationMinutes?: number;
  fromPackageCode?: string | null;
  toPackageCode?: string | null;
  fromGuestCount?: number | null;
  toGuestCount?: number | null;
  fromAddons?: MailAddon[];
  toAddons?: MailAddon[];
  couponCode?: string | null;
  promotionName?: string | null;
  bookingNumber?: string;
}): Letter {
  const zone = input.timeZone || ZONE;
  const unchanged = sameInstant(input.fromStartAt, input.toStartAt);
  const intro = unchanged
    ? 'Your booking has been updated. The visit time is the same.'
    : 'Your booking has been updated.';
  const booked = visitLines({
    startAt: input.toStartAt,
    timeZone: zone,
    durationMinutes: input.durationMinutes,
    packageCode: input.toPackageCode,
    guestCount: input.toGuestCount,
    venueName: input.venueName,
    addons: input.toAddons,
  }, unchanged ? 'When' : 'New time');
  const changes: string[] = [];
  if (!unchanged) changes.push(`Previous time: ${formatWhen(input.fromStartAt, zone)}`);
  const fromPackage = packageLabel(input.fromPackageCode);
  const toPackage = packageLabel(input.toPackageCode);
  if (fromPackage && toPackage && fromPackage !== toPackage) changes.push(`Package: ${fromPackage} → ${toPackage}`);
  if (input.fromGuestCount != null && input.toGuestCount != null && input.fromGuestCount !== input.toGuestCount) {
    changes.push(`Guests: ${input.fromGuestCount} → ${input.toGuestCount}`);
  }
  const fromAddons = (input.fromAddons ?? []).map(addonLabel).sort().join(', ');
  const toAddons = (input.toAddons ?? []).map(addonLabel).sort().join(', ');
  if ((input.fromAddons || input.toAddons) && fromAddons !== toAddons) {
    changes.push(`Add-ons: ${fromAddons || 'none'} → ${toAddons || 'none'}`);
  }
  const price = [`Total: ${rupees(input.toAmountCents, input.currency)}`];
  if (input.fromAmountCents !== input.toAmountCents) {
    price.push(`Previous total: ${rupees(input.fromAmountCents, input.currency)}`);
    const gap = input.toAmountCents - input.fromAmountCents;
    price.push(gap > 0
      ? `Difference paid: ${rupees(gap, input.currency)}`
      : `To be returned: ${rupees(-gap, input.currency)}`);
  }
  if (input.couponCode) price.push(`Coupon: ${input.couponCode}`);
  if (input.promotionName) price.push(`Promotion: ${input.promotionName}`);
  return render('Your Arcade booking has been updated', intro, [
    { title: 'Your booking', lines: booked },
    { title: 'What changed', lines: changes },
    { title: 'Price', lines: price },
  ], input.bookingNumber || input.bookingId);
}

export type CancellationLetter = VisitFacts & {
  bookingId: string;
  bookingNumber?: string;
  creditNoteNumber?: string;
  reason: string;
  note?: string;
  refundCents?: number;
  currency?: string;
};

function cancellationLines(input: CancellationLetter, extra: string[] = []): string[] {
  return [...visitLines(input), `Reason: ${input.reason}`, ...(input.note ? [`Note: ${input.note}`] : []), ...extra];
}

export function cancellationRequestedLetter(input: CancellationLetter): Letter {
  return render(
    'We received your Arcade cancellation request',
    'We received your cancellation request. The visit stays booked until it is approved.',
    [{ title: 'Your booking', lines: cancellationLines(input) }],
    input.bookingNumber || input.bookingId,
  );
}

export function cancellationAcceptedLetter(input: CancellationLetter): Letter {
  const refund = input.refundCents && input.refundCents > 0
    ? [
      ...(input.creditNoteNumber ? [`Credit note: ${input.creditNoteNumber}`] : []),
      `Refund pending: ${rupees(input.refundCents, input.currency)}`,
      'This amount is owed. It has not been sent back yet.',
    ]
    : ['No refund is due.'];
  return render(
    'Your Arcade cancellation is accepted',
    'Your cancellation is accepted.',
    [{ title: 'Your booking', lines: cancellationLines(input, refund) }],
    input.bookingNumber || input.bookingId,
  );
}

export function cancellationRejectedLetter(input: CancellationLetter): Letter {
  return render(
    'Your Arcade cancellation request was not accepted',
    'Your cancellation request was not accepted. The visit is still booked.',
    [{ title: 'Your booking', lines: cancellationLines(input) }],
    input.bookingNumber || input.bookingId,
  );
}
