import { describe, expect, it } from 'vitest';
import { cancellationAcceptedLetter, cancellationRejectedLetter, cancellationRequestedLetter, earnedLetter, rescheduledLetter, tierLetter } from '../src/application/letters';

describe('reschedule mail', () => {
  it('describes the visit in local time when the clock does not change', () => {
    const letter = rescheduledLetter({
      bookingId: '9ec712dd-bffb-4692-938f-0f076b358253',
      fromStartAt: '2026-12-18T05:30:00.000Z',
      toStartAt: '2026-12-18T05:30:00.000Z',
      fromAmountCents: 878500,
      toAmountCents: 964300,
      currency: 'INR',
      venueName: 'Palladium Mall Ahmedabad',
      durationMinutes: 60,
      fromPackageCode: 'CLASSIC',
      toPackageCode: 'LITE',
      fromGuestCount: 15,
      toGuestCount: 12,
      fromAddons: [],
      toAddons: [{ name: 'Black Forest Cake', quantity: 1 }],
    });
    expect(letter.subject).toMatch(/updated/i);
    expect(letter.text).toContain('The visit time is the same');
    expect(letter.text).toContain('11:00');
    expect(letter.text).toContain('Palladium Mall Ahmedabad');
    expect(letter.text).toContain('Package: Lite');
    expect(letter.text).toContain('Guests: 12');
    expect(letter.text).toContain('Black Forest Cake');
    expect(letter.text).toContain('Package: Classic → Lite');
    expect(letter.text).toContain('Guests: 15 → 12');
    expect(letter.text).not.toContain('2026-12-18T05:30');
    expect(letter.text).not.toContain('moved from');
  });

  it('describes earned points with the visit', () => {
    const letter = earnedLetter({
      points: 1364,
      bookingId: '9ec712dd-bffb-4692-938f-0f076b358253',
      amountCents: 964300,
      currency: 'INR',
      startAt: '2026-12-18T05:30:00.000Z',
      durationMinutes: 60,
      packageCode: 'LITE',
      guestCount: 12,
    });
    expect(letter.subject).toMatch(/reward points/i);
    expect(letter.text).toContain('1364');
    expect(letter.text).toContain('Lite');
    expect(letter.text).toContain('Guests: 12');
    expect(letter.text).toContain('11:00');
  });

  it('describes a tier change with the visit', () => {
    const letter = tierLetter({
      fromTier: 'BRONZE',
      toTier: 'SILVER',
      points: 1364,
      bookingId: '9ec712dd-bffb-4692-938f-0f076b358253',
      packageCode: 'LITE',
      guestCount: 12,
    });
    expect(letter.subject).toMatch(/tier changed/i);
    expect(letter.text).toContain('SILVER');
    expect(letter.text).toContain('BRONZE');
    expect(letter.text).toContain('Lite');
  });
});

describe('cancellation mail', () => {
  const visit = {
    bookingId: '9ec712dd-bffb-4692-938f-0f076b358253',
    reason: 'Change of plans',
    startAt: '2026-12-18T05:30:00.000Z',
    durationMinutes: 60,
    packageCode: 'CLASSIC',
    guestCount: 12,
    currency: 'INR',
  };

  it('accepts a cancellation and names the pending refund', () => {
    const letter = cancellationAcceptedLetter({ ...visit, refundCents: 964300 });
    expect(letter.subject).toMatch(/accepted/i);
    expect(letter.text).toContain('Friday');
    expect(letter.text).toContain('11:00');
    expect(letter.text).toContain('Classic');
    expect(letter.text).toContain('Guests: 12');
    expect(letter.text).toContain('Refund pending');
    expect(letter.text).not.toContain('2026-12-18T05:30');
  });

  it('prints the booking number and credit note when they exist', () => {
    const letter = cancellationAcceptedLetter({
      ...visit,
      refundCents: 912330,
      bookingNumber: '2026-27/001',
      creditNoteNumber: '2026-27/001/CN01',
    });
    expect(letter.text).toContain('2026-27/001');
    expect(letter.text).toContain('Credit note: 2026-27/001/CN01');
    expect(letter.text).not.toContain(visit.bookingId);
  });

  it('confirms a request without cancelling the visit', () => {
    const letter = cancellationRequestedLetter(visit);
    expect(letter.subject).toMatch(/request/i);
    expect(letter.text).toContain('stays booked');
    expect(letter.text).toContain('Change of plans');
  });

  it('keeps the visit booked when the request is rejected', () => {
    const letter = cancellationRejectedLetter({ ...visit, note: 'The party room is already set.' });
    expect(letter.subject).toMatch(/not accepted/i);
    expect(letter.text).toContain('still booked');
    expect(letter.text).toContain('The party room is already set.');
  });
});
