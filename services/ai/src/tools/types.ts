import type { AiBookingDraft, AiChatCard } from '@arcade/contracts';

export type ToolAuth = {
  authorization?: string;
  subject?: string;
  roles?: string;
  email?: string;
};

export type ToolContext = {
  catalogUrl: string;
  bookingUrl: string;
  auth: ToolAuth;
  draft: AiBookingDraft;
  customerDates?: string[];
  confirmedDraftDate?: string;
  latestCustomerMessage?: string;
};

export type ToolOutcome = {
  result: Record<string, unknown>;
  draft: AiBookingDraft;
  cards: AiChatCard[];
};

export type CatalogVenue = {
  id: string;
  name: string;
  slug: string;
  city: string;
  mall: string;
  address: string;
  phone: string;
  email: string;
  description: string;
  timezone: string;
  active: boolean;
  partyTypeIds: string[];
  packageCodes: string[];
};

export type CatalogPackage = {
  code: string;
  name: string;
  description: string;
  pricePerPersonCents: number;
  currency: string;
  minGuests: number;
  maxGuests: number;
  durationMinutes: number;
  active: boolean;
  inclusionIds: string[];
  venueId?: string;
};

export type CatalogMachine = {
  id: string;
  name: string;
  status: string;
  pricePerHourCents: number | null;
  currency: string | null;
};

export type VenueHour = {
  dayOfWeek: number;
  opensAt: string;
  closesAt: string;
  active: boolean;
};

export type PartyRoom = {
  id: string;
  name: string;
  capacity: number;
  active: boolean;
};

export type AddonOffer = {
  id: string;
  name: string;
  description: string;
  unitPriceCents: number;
  currency: string;
  pricingModel: string;
  minQty: number;
  maxQty: number;
  active: boolean;
};

export type PartyAvailability = {
  timezone: string;
  days: Array<{
    date: string;
    state: string;
    slots: Array<{ clock: string; state: string }>;
  }>;
};

export type PartyQuote = {
  amountCents: number;
  currency: string;
  packageCents: number;
  loyaltyDiscountCents?: number;
};
