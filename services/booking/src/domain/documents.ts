const ZONE = 'Asia/Kolkata';

export function financialYear(date: Date, timeZone = ZONE): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric' }).formatToParts(date);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function formatSequence(sequence: number, width: number): string {
  return String(sequence).padStart(width, '0');
}

export function formatBookingNumber(year: string, sequence: number): string {
  return `${year}/${formatSequence(sequence, 3)}`;
}

export function formatDocumentNumber(bookingNumber: string, kind: 'BILL' | 'CREDIT_NOTE', sequence: number): string {
  const prefix = kind === 'BILL' ? 'BILL' : 'CN';
  return `${bookingNumber}/${prefix}${formatSequence(sequence, 2)}`;
}
