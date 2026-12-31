import type { AiBookingDraft, PartyAvailability, PartyQuote } from '@arcade/contracts';
import { api } from './api';

export const PARTY_DRAFT_KEY = 'arcade.site.party.draft';
export const AI_CONVERSATION_KEY = 'arcade.site.ai.conversation';

export function readActiveConversationId(): string | null {
  return sessionStorage.getItem(AI_CONVERSATION_KEY);
}

export function saveActiveConversationId(id: string | null) {
  if (id) sessionStorage.setItem(AI_CONVERSATION_KEY, id);
  else sessionStorage.removeItem(AI_CONVERSATION_KEY);
}

export function isEmptyPartyDraft(draft: PartyDraft): boolean {
  return !draft.venueId && !draft.packageCode && !draft.guestCount && !draft.date && !draft.clock;
}

export type PartyDraft = AiBookingDraft;

export function emptyPartyDraft(): PartyDraft {
  return {};
}

export function readPartyDraft(): PartyDraft {
  try {
    const raw = sessionStorage.getItem(PARTY_DRAFT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PartyDraft;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writePartyDraft(draft: PartyDraft) {
  sessionStorage.setItem(PARTY_DRAFT_KEY, JSON.stringify(draft));
}

export function mergePartyDraft(base: PartyDraft, patch: PartyDraft): PartyDraft {
  return { ...base, ...patch };
}

export function furthestPartyStep(draft: PartyDraft): 'venue' | 'package' | 'guests' | 'when' | 'extras' {
  if (!draft.venueId) return 'venue';
  if (!draft.packageCode) return 'package';
  if (!draft.guestCount) return 'guests';
  if (!draft.date || !draft.clock) return 'when';
  return 'extras';
}

export function zonedStart(day: string, clock: string, timeZone: string) {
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

export async function revalidatePartyDraft(draft: PartyDraft, token?: string | null): Promise<{
  draft: PartyDraft;
  error?: string;
  slots?: PartyAvailability['days'][number]['slots'];
  timezone?: string;
}> {
  if (!draft.venueId || !draft.packageCode || !draft.guestCount || !draft.date || !draft.clock) {
    return { draft, error: 'Choose a venue, package, guests, date, and start time first.' };
  }
  const availability = await api<PartyAvailability>(
    `/api/booking/party-availability?venueId=${draft.venueId}&packageCode=${encodeURIComponent(draft.packageCode)}&from=${draft.date}&to=${draft.date}`,
  );
  const day = availability.days.find((item) => item.date === draft.date);
  const slot = day?.slots.find((item) => item.clock === draft.clock);
  if (!slot || slot.state !== 'AVAILABLE') {
    return {
      draft: { ...draft, clock: undefined, quote: null },
      error: 'That party slot is no longer available. Choose another time.',
      slots: day?.slots,
      timezone: availability.timezone,
    };
  }
  const quote = await api<PartyQuote>('/api/booking/party-quote', {
    method: 'POST',
    body: JSON.stringify({
      venueId: draft.venueId,
      packageCode: draft.packageCode,
      guestCount: draft.guestCount,
      startAt: zonedStart(draft.date, draft.clock, draft.timezone || availability.timezone || 'Asia/Kolkata'),
      ...(draft.addons?.length ? { addons: draft.addons } : {}),
      ...(draft.couponCode ? { couponCode: draft.couponCode } : {}),
    }),
  }, token);
  return {
    draft: {
      ...draft,
      timezone: draft.timezone || availability.timezone,
      quote: {
        amountCents: quote.amountCents,
        currency: quote.currency,
        packageCents: quote.packageCents,
        loyaltyDiscountCents: quote.loyaltyDiscountCents,
      },
    },
  };
}
