import { todayInZone } from './time';

const MONTHS: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

export function unwrapCustomerMessage(message: string): string {
  const wrapped = message.match(/"""([\s\S]*?)"""/);
  return wrapped?.[1] ?? message;
}

function isoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function addIsoDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (date ?? 1) + days)).toISOString().slice(0, 10);
}

function withYear(month: number, day: number, today: string): string | null {
  const year = Number(today.slice(0, 4));
  const thisYear = isoDate(year, month, day);
  if (!thisYear) return null;
  return thisYear < today ? isoDate(year + 1, month, day) : thisYear;
}

export function datesMentionedByCustomer(messages: string[], now = new Date(), timeZone = 'Asia/Kolkata'): string[] {
  const today = todayInZone(timeZone, now);
  const found = new Set<string>();
  for (const message of messages) {
    const text = unwrapCustomerMessage(message);
    for (const match of text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) {
      const date = isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
      if (date) found.add(date);
    }
    for (const match of text.matchAll(/\b(\d{1,2})[/. -](\d{1,2})[/. -](20\d{2})\b/g)) {
      const date = isoDate(Number(match[3]), Number(match[2]), Number(match[1]));
      if (date) found.add(date);
    }
    for (const match of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)(?:\s+(20\d{2}))?\b/gi)) {
      const month = MONTHS[match[2]!.toLowerCase()];
      const date = match[3] ? isoDate(Number(match[3]), month ?? 0, Number(match[1])) : withYear(month ?? 0, Number(match[1]), today);
      if (date) found.add(date);
    }
    for (const match of text.matchAll(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,)?(?:\s+(20\d{2}))?\b/gi)) {
      const month = MONTHS[match[1]!.toLowerCase()];
      const date = match[3] ? isoDate(Number(match[3]), month ?? 0, Number(match[2])) : withYear(month ?? 0, Number(match[2]), today);
      if (date) found.add(date);
    }
    if (/\btoday\b/i.test(text)) found.add(today);
    if (/\btomorrow\b/i.test(text)) found.add(addIsoDays(today, 1));
  }
  return [...found];
}

export function isPackageOrVenueSelection(message: string): boolean {
  const text = unwrapCustomerMessage(message);
  return /i'd like to book at\b/i.test(text) || /i'd like the\b.+\bpackage\b/i.test(text);
}

export function dateWasChosenByCustomer(date: string, input: {
  customerDates?: string[];
  confirmedDraftDate?: string;
  latestCustomerMessage?: string;
}): boolean {
  if (input.customerDates === undefined) return true;
  if (input.customerDates.includes(date)) return true;
  const latest = input.latestCustomerMessage ?? '';
  return input.confirmedDraftDate === date && !isPackageOrVenueSelection(latest);
}
