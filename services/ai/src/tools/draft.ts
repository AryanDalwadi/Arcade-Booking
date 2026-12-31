import { aiBookingDraftSchema, type AiBookingDraft } from '@arcade/contracts';

export function emptyDraft(): AiBookingDraft {
  return {};
}

export function parseDraft(value: unknown): AiBookingDraft {
  const parsed = aiBookingDraftSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}

export function mergeDraft(base: AiBookingDraft, patch: AiBookingDraft): AiBookingDraft {
  const next: AiBookingDraft = { ...base, ...patch };
  if (patch.venueId && base.venueId && patch.venueId !== base.venueId) {
    delete next.packageCode;
    delete next.packageName;
    delete next.date;
    delete next.clock;
    delete next.addons;
    delete next.quote;
  }
  if (patch.packageCode && base.packageCode && patch.packageCode !== base.packageCode) {
    delete next.date;
    delete next.clock;
    delete next.quote;
  }
  if ((patch.date && base.date && patch.date !== base.date) || (patch.clock && base.clock && patch.clock !== base.clock)) {
    delete next.quote;
  }
  if (patch.guestCount && base.guestCount && patch.guestCount !== base.guestCount) {
    delete next.quote;
  }
  return parseDraft(next);
}

export function draftReadyForContinue(draft: AiBookingDraft): boolean {
  return Boolean(draft.venueId && draft.packageCode && draft.guestCount && draft.date && draft.clock);
}
