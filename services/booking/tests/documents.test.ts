import { describe, expect, it } from 'vitest';
import { financialYear, formatBookingNumber, formatDocumentNumber } from '../src/domain/documents';

describe('booking numbers', () => {
  it('uses the Indian financial year in Asia/Kolkata', () => {
    expect(financialYear(new Date('2026-12-15T06:30:00.000Z'))).toBe('2026-27');
    expect(financialYear(new Date('2026-03-31T18:00:00.000Z'))).toBe('2025-26');
    expect(financialYear(new Date('2027-03-31T18:00:00.000Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-03-31T19:00:00.000Z'))).toBe('2027-28');
  });

  it('pads the booking sequence and keeps later digits', () => {
    expect(formatBookingNumber('2026-27', 1)).toBe('2026-27/0001');
    expect(formatBookingNumber('2026-27', 10000)).toBe('2026-27/10000');
  });

  it('numbers bills and credit notes under the same booking', () => {
    expect(formatDocumentNumber('2026-27/001', 'BILL', 1)).toBe('2026-27/001/BILL01');
    expect(formatDocumentNumber('2026-27/001', 'BILL', 2)).toBe('2026-27/001/BILL02');
    expect(formatDocumentNumber('2026-27/001', 'CREDIT_NOTE', 1)).toBe('2026-27/001/CN01');
    expect(formatDocumentNumber('2026-27/002', 'BILL', 1)).toBe('2026-27/002/BILL01');
  });
});
