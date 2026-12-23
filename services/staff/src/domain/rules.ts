export const EARLY_CHECK_IN_MINUTES = 15;
export const LATE_GRACE_MINUTES = 15;
export const MAX_DAILY_HOURS = 12;

export function employeeCode(sequence: number): string {
  return `EMP-${String(sequence).padStart(3, '0')}`;
}

export function minutesBetween(startTime: string, endTime: string): number {
  return toMinutes(endTime) - toMinutes(startTime);
}

export function hoursBetween(startTime: string, endTime: string): number {
  return minutesBetween(startTime, endTime) / 60;
}

export function overlaps(startA: string, endA: string, startB: string, endB: string): boolean {
  return toMinutes(startA) < toMinutes(endB) && toMinutes(startB) < toMinutes(endA);
}

export function canCheckIn(now: Date, shiftStart: Date): { ok: boolean; code?: string; message?: string } {
  const earliest = new Date(shiftStart.getTime() - EARLY_CHECK_IN_MINUTES * 60_000);
  if (now < earliest) {
    return { ok: false, code: 'CHECK_IN_TOO_EARLY', message: 'Check-in opens 15 minutes before shift start' };
  }
  return { ok: true };
}

export function isLate(checkIn: Date, shiftStart: Date): boolean {
  return checkIn.getTime() > shiftStart.getTime() + LATE_GRACE_MINUTES * 60_000;
}

export function exceedsDailyHours(existingHours: number, nextHours: number): boolean {
  return existingHours + nextHours > MAX_DAILY_HOURS + 1e-9;
}

export function combineDateTime(workDate: string, time: string, timeZone = 'Asia/Kolkata'): Date {
  return new Date(`${workDate}T${time}:00${offsetFor(timeZone)}`);
}

export function isoDate(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

export function clockTime(value: Date | string): string {
  return String(value).slice(0, 5);
}

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function offsetFor(timeZone: string): string {
  if (timeZone === 'Asia/Kolkata') return '+05:30';
  return 'Z';
}
