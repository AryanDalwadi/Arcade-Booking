import { describe, expect, it } from 'vitest';
import {
  canCheckIn,
  employeeCode,
  exceedsDailyHours,
  hoursBetween,
  isLate,
  isoDate,
  overlaps,
} from '../src/domain/rules';

describe('staff scheduling rules', () => {
  it('generates sequential employee IDs', () => {
    expect(employeeCode(1)).toBe('EMP-001');
    expect(employeeCode(12)).toBe('EMP-012');
  });

  it('allows check-in from 15 minutes before start and rejects earlier punches', () => {
    const start = new Date('2026-12-22T11:00:00+05:30');
    expect(canCheckIn(new Date('2026-12-22T10:45:00+05:30'), start).ok).toBe(true);
    expect(canCheckIn(new Date('2026-12-22T10:44:00+05:30'), start).ok).toBe(false);
  });

  it('marks late only after the 15-minute grace period', () => {
    const start = new Date('2026-12-22T11:00:00+05:30');
    expect(isLate(new Date('2026-12-22T11:15:00+05:30'), start)).toBe(false);
    expect(isLate(new Date('2026-12-22T11:16:00+05:30'), start)).toBe(true);
  });

  it('normalizes postgres date values before overlap checks', () => {
    expect(isoDate('2026-12-22')).toBe('2026-12-22');
    expect(isoDate(new Date('2026-12-22T00:00:00.000Z'))).toBe('2026-12-22');
  });

  it('rejects overlapping shifts and days over 12 hours', () => {
    expect(overlaps('11:00', '16:00', '15:00', '21:00')).toBe(true);
    expect(overlaps('11:00', '16:00', '16:00', '21:00')).toBe(false);
    expect(hoursBetween('11:00', '21:00')).toBe(10);
    expect(exceedsDailyHours(8, 5)).toBe(true);
    expect(exceedsDailyHours(6, 6)).toBe(false);
  });
});
