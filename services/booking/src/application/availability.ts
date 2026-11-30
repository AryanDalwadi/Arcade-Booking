import { partyStartClocks, type PartyAvailability, type PartySlotAvailabilityState, type VenueHour } from '@arcade/contracts';

export type AvailabilityOccupancy = {
  status: string;
  startAt: Date;
  durationMinutes: number;
};

export type AvailabilityInput = {
  timezone: string;
  from: string;
  to: string;
  durationMinutes: number;
  hours: VenueHour[];
  blackouts: string[];
  occupancy: AvailabilityOccupancy[];
  now: Date;
};

export function buildPartyAvailability(input: AvailabilityInput): PartyAvailability {
  const blackouts = new Set(input.blackouts);
  const days = eachDay(input.from, input.to).map((date) => {
    const slots = partyStartClocks.map((clock) => ({
      clock,
      state: classifySlot(input, date, clock, blackouts),
    }));
    return { date, state: dayState(slots.map((slot) => slot.state)), slots };
  });
  return { timezone: input.timezone, days };
}

export function availabilitySpanDays(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

function classifySlot(
  input: AvailabilityInput,
  date: string,
  clock: (typeof partyStartClocks)[number],
  blackouts: Set<string>,
): PartySlotAvailabilityState {
  const start = new Date(zonedStart(date, clock, input.timezone));
  const end = new Date(start.getTime() + input.durationMinutes * 60_000);
  const local = localParts(start, input.timezone);
  const localEnd = localParts(end, input.timezone);
  const hour = input.hours.find((item) => item.dayOfWeek === local.weekday && item.active);
  const outside = !hour
    || local.date !== localEnd.date
    || local.minutes < minutesOf(hour.opensAt)
    || localEnd.minutes > minutesOf(hour.closesAt);
  if (blackouts.has(date) || outside || start.getTime() <= input.now.getTime()) return 'UNAVAILABLE';
  const hits = input.occupancy.filter((row) => overlaps(row, start, end));
  if (hits.some((row) => row.status === 'CONFIRMED')) return 'BOOKED';
  if (hits.length > 0) return 'TEMPORARILY_HELD';
  return 'AVAILABLE';
}

function dayState(slots: PartySlotAvailabilityState[]): 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE' {
  if (slots.every((state) => state === 'AVAILABLE')) return 'AVAILABLE';
  if (slots.some((state) => state === 'AVAILABLE')) return 'PARTIAL';
  return 'UNAVAILABLE';
}

function overlaps(row: AvailabilityOccupancy, start: Date, end: Date): boolean {
  const rowEnd = row.startAt.getTime() + row.durationMinutes * 60_000;
  return row.startAt.getTime() < end.getTime() && rowEnd > start.getTime();
}

function eachDay(from: string, to: string): string[] {
  const days: string[] = [];
  let cursor = from;
  while (cursor <= to && days.length < 43) {
    days.push(cursor);
    cursor = addUtcDays(cursor, 1);
  }
  return days;
}

function addUtcDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (date ?? 1) + count)).toISOString().slice(0, 10);
}

function minutesOf(clock: string) {
  const [hour, minute] = clock.split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

function zonedStart(day: string, clock: string, timeZone: string) {
  const [year, month, date] = day.split('-').map(Number);
  const [hour, minute] = clock.split(':').map(Number);
  const guess = Date.UTC(year ?? 0, (month ?? 1) - 1, date ?? 1, hour ?? 0, minute ?? 0);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(guess));
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'));
  return new Date(guess - (asUtc - guess)).toISOString();
}

function localParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(date);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    minutes: Number(read('hour')) * 60 + Number(read('minute')),
    weekday: weekdays.indexOf(read('weekday')),
  };
}
