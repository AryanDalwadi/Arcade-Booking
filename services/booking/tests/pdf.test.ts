import { describe, expect, it } from 'vitest';
import { renderReceiptPdf } from '../src/domain/receiptPdf';
import { assembleSnapshot, type AssembleSnapshotInput, type ReceiptSnapshot } from '../src/domain/snapshot';

const bookingId = '30000000-0000-4000-8000-000000000001';

function party(): AssembleSnapshotInput {
  return {
    bookingNumber: '2026-27/001',
    bookingId,
    startAt: '2026-12-20T10:00:00.000Z',
    durationMinutes: 90,
    guestCount: 8,
    packageCode: 'CLASSIC',
    machineName: null,
    venueId: '20000000-0000-4000-8000-000000000001',
    billTo: { name: 'Asha', email: 'asha@example.com' },
    venue: { name: 'Phoenix', mall: 'Phoenix Mall', address: 'Road', city: 'Ahmedabad', phone: '999' },
    addons: [],
    promotionName: null,
    promotionCents: 0,
    couponCode: null,
    couponCents: 0,
    loyaltyPoints: 0,
    loyaltyCents: 0,
    packageCents: 49900,
    bookingAmountCents: 49900,
    collectedCents: 49900,
    currency: 'INR',
    method: 'RAZORPAY',
    reference: 'pay_123',
    purpose: 'BOOKING',
    kind: 'BILL',
    relatedDocumentNumber: null,
    refundReason: null,
    strict: true,
  };
}

function pdfText(body: Buffer): string {
  return body.toString('latin1').replace(/<([0-9a-fA-F]+)>/g, (_match, hex: string) => {
    let text = '';
    for (let index = 0; index < hex.length; index += 2) {
      text += String.fromCharCode(Number.parseInt(hex.slice(index, index + 2), 16));
    }
    return text;
  });
}

describe('receipt pdf', () => {
  it('starts with a PDF header and includes the bill number and collected rupees', async () => {
    const snapshot = assembleSnapshot(party());
    const body = await renderReceiptPdf({
      documentNumber: '2026-27/001/BILL01',
      kind: 'BILL',
      issuedAt: '2026-12-16T10:00:00.000Z',
      amountCents: 49900,
      currency: 'INR',
    }, snapshot);
    const text = pdfText(body);
    expect(body.subarray(0, 4).toString()).toBe('%PDF');
    expect(text).toContain('2026-27/001/BILL01');
    expect(text).toContain('DESCRIPTION');
    expect(text).toContain('Amount collected');
    expect(text).toContain('Rs 499.00');
    expect(text).not.toContain('GST');
  });

  it('leaves the bill snapshot unchanged when a credit note is rendered', async () => {
    const bill = assembleSnapshot(party());
    const before = structuredClone(bill);
    const note: ReceiptSnapshot = {
      ...bill,
      collectedCents: 10000,
      relatedDocumentNumber: '2026-27/001/BILL01',
      refundReason: 'CANCELLATION:request',
    };
    const body = await renderReceiptPdf({
      documentNumber: '2026-27/001/CN01',
      kind: 'CREDIT_NOTE',
      issuedAt: '2026-12-16T12:00:00.000Z',
      amountCents: 10000,
      currency: 'INR',
    }, note);
    const text = pdfText(body);
    expect(text).toContain('2026-27/001/CN01');
    expect(text).toContain('Rs 100.00');
    expect(text).toContain('Cancellation');
    expect(text).toContain('2026-27/001/BILL01');
    expect(text).not.toContain('GST');
    expect(bill).toEqual(before);
  });

  it('prints the test tax breakdown without calling the bill a tax invoice', async () => {
    const snapshot = assembleSnapshot({
      ...party(),
      packageCents: 550000,
      bookingAmountCents: 649000,
      collectedCents: 649000,
      tax: {
        mode: 'EXCLUSIVE',
        taxablePaise: 550000,
        cgstPaise: 49500,
        sgstPaise: 49500,
        igstPaise: 0,
        taxPaise: 99000,
        payablePaise: 649000,
        intraState: true,
        gstRateBps: 1800,
        cgstRateBps: 900,
        sgstRateBps: 900,
        igstRateBps: 1800,
      },
    });
    const body = await renderReceiptPdf({
      documentNumber: '2026-27/001/BILL02',
      kind: 'BILL',
      issuedAt: '2026-12-16T10:00:00.000Z',
      amountCents: 649000,
      currency: 'INR',
    }, snapshot);
    const text = pdfText(body);
    expect(text).toContain('CGST');
    expect(text).toContain('SGST');
    expect(text).toContain('9%');
    expect(text).toContain('18%');
    expect(text).toContain('Rs 495.00');
    expect(text).toContain('Rs 6,490.00');
    expect(text).not.toContain('GSTIN');
    expect(text).not.toContain('HSN');
    expect(text).not.toContain('Tax invoice');
  });
});
