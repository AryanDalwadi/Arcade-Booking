import type { AiBookingDraft, AiChatCard } from '@arcade/contracts';
import { fetchServiceData, ServiceRequestError } from '../adapters/http';
import { dateWasChosenByCustomer } from './customer-dates';
import { mergeDraft } from './draft';
import { todayInZone, zonedStart } from './time';
import type {
  AddonOffer,
  CatalogMachine,
  CatalogPackage,
  CatalogVenue,
  PartyAvailability,
  PartyQuote,
  PartyRoom,
  ToolContext,
  ToolOutcome,
  VenueHour,
} from './types';
import { isToolName, parseToolArgs, type ToolArgs, type ToolName } from './validators';

function fail(message: string, draft: AiBookingDraft, extra: Record<string, unknown> = {}): ToolOutcome {
  return { result: { ok: false, error: message, ...extra }, draft, cards: [] };
}

const ASK_FOR_DATE = 'Ask the customer which party date they want before showing start times. Do not choose a date for them.';

function dateConfirmed(date: string, ctx: ToolContext): boolean {
  return dateWasChosenByCustomer(date, {
    customerDates: ctx.customerDates,
    confirmedDraftDate: ctx.confirmedDraftDate,
    latestCustomerMessage: ctx.latestCustomerMessage,
  });
}

function authHeaders(auth: ToolContext['auth']): Record<string, string> {
  const headers: Record<string, string> = {};
  if (auth.authorization) headers.authorization = auth.authorization;
  if (auth.subject) headers['x-auth-subject'] = auth.subject;
  if (auth.roles) headers['x-auth-roles'] = auth.roles;
  if (auth.email) headers['x-auth-email'] = auth.email;
  return headers;
}

function friendlyHttp(error: unknown, fallback: string): string {
  if (error instanceof ServiceRequestError) {
    if (error.code === 'VENUE_UNAVAILABLE' || /venue was not found/i.test(error.message)) return 'That venue was not found or is closed.';
    if (error.code === 'PACKAGE_NOT_FOUND' || /package is not offered/i.test(error.message)) return 'That package is not offered at this venue.';
    if (/guest/i.test(error.message)) return error.message;
    if (/past|already started|too soon/i.test(error.message)) return error.message;
    return error.message || fallback;
  }
  return fallback;
}

function matchesLocation(venue: CatalogVenue, needle: string): boolean {
  const value = needle.trim().toLowerCase();
  return [venue.name, venue.city, venue.mall, venue.address, venue.slug]
    .some((part) => part.toLowerCase().includes(value));
}

async function loadVenues(ctx: ToolContext): Promise<CatalogVenue[]> {
  const venues = await fetchServiceData<CatalogVenue[]>(`${ctx.catalogUrl}/v1/venues`);
  return venues.filter((venue) => venue.active);
}

async function loadPackages(ctx: ToolContext, venueId?: string): Promise<CatalogPackage[]> {
  if (venueId) {
    return fetchServiceData<CatalogPackage[]>(`${ctx.catalogUrl}/v1/venues/${venueId}/packages`);
  }
  return fetchServiceData<CatalogPackage[]>(`${ctx.catalogUrl}/v1/package-templates`);
}

function venueCard(venues: CatalogVenue[]): AiChatCard {
  return {
    type: 'venues',
    venues: venues.map((venue) => ({
      id: venue.id,
      name: venue.name,
      city: venue.city,
      mall: venue.mall,
      address: venue.address,
      description: venue.description,
    })),
  };
}

function packageCard(packages: CatalogPackage[], venueId?: string): AiChatCard {
  return {
    type: 'packages',
    venueId,
    packages: packages.map((pack) => ({
      code: pack.code,
      name: pack.name,
      description: pack.description,
      pricePerPersonCents: pack.pricePerPersonCents,
      currency: pack.currency,
      minGuests: pack.minGuests,
      maxGuests: pack.maxGuests,
      durationMinutes: pack.durationMinutes,
    })),
  };
}

async function getVenues(ctx: ToolContext, args: ToolArgs['get_venues']): Promise<ToolOutcome> {
  try {
    let venues = await loadVenues(ctx);
    if (args.venueId) venues = venues.filter((venue) => venue.id === args.venueId);
    const place = args.city || args.location;
    if (place) venues = venues.filter((venue) => matchesLocation(venue, place));
    if (args.guestCount) {
      const kept: CatalogVenue[] = [];
      for (const venue of venues) {
        const packages = await loadPackages(ctx, venue.id).catch(() => [] as CatalogPackage[]);
        if (packages.some((pack) => pack.active && args.guestCount! >= pack.minGuests && args.guestCount! <= pack.maxGuests)) {
          kept.push(venue);
        }
      }
      venues = kept;
    }
    if (venues.length === 0) return fail('No matching venue was found.', ctx.draft);
    const draft = venues.length === 1
      ? mergeDraft(ctx.draft, { venueId: venues[0]!.id, venueName: venues[0]!.name, timezone: venues[0]!.timezone })
      : ctx.draft;
    return {
      result: { ok: true, venues: venues.map((venue) => ({ id: venue.id, name: venue.name, city: venue.city, mall: venue.mall, address: venue.address, timezone: venue.timezone, packageCodes: venue.packageCodes })) },
      draft,
      cards: [venueCard(venues)],
    };
  } catch (error) {
    return fail(friendlyHttp(error, 'Venues could not be loaded right now.'), ctx.draft);
  }
}

async function getVenueDetails(ctx: ToolContext, args: ToolArgs['get_venue_details']): Promise<ToolOutcome> {
  try {
    const venues = await loadVenues(ctx);
    const venue = venues.find((item) => item.id === args.venueId);
    if (!venue) return fail('That venue was not found or is closed.', ctx.draft);
    const [hours, rooms, packages, machines] = await Promise.all([
      fetchServiceData<VenueHour[]>(`${ctx.catalogUrl}/v1/venues/${venue.id}/hours`).catch(() => [] as VenueHour[]),
      fetchServiceData<PartyRoom[]>(`${ctx.catalogUrl}/v1/venues/${venue.id}/rooms`).catch(() => [] as PartyRoom[]),
      loadPackages(ctx, venue.id).catch(() => [] as CatalogPackage[]),
      fetchServiceData<CatalogMachine[]>(`${ctx.catalogUrl}/v1/machines`).catch(() => [] as CatalogMachine[]),
    ]);
    const draft = mergeDraft(ctx.draft, { venueId: venue.id, venueName: venue.name, timezone: venue.timezone });
    return {
      result: {
        ok: true,
        venue: {
          id: venue.id,
          name: venue.name,
          city: venue.city,
          mall: venue.mall,
          address: venue.address,
          phone: venue.phone,
          email: venue.email,
          description: venue.description,
          timezone: venue.timezone,
        },
        hours,
        rooms: rooms.filter((room) => room.active),
        packages: packages.filter((pack) => pack.active).map((pack) => ({ code: pack.code, name: pack.name, minGuests: pack.minGuests, maxGuests: pack.maxGuests })),
        machines: machines.filter((machine) => machine.status === 'ACTIVE').map((machine) => ({ id: machine.id, name: machine.name })),
      },
      draft,
      cards: [venueCard([venue]), ...(packages.some((pack) => pack.active) ? [packageCard(packages.filter((pack) => pack.active), venue.id)] : [])],
    };
  } catch (error) {
    return fail(friendlyHttp(error, 'Venue details could not be loaded right now.'), ctx.draft);
  }
}

async function getPackages(ctx: ToolContext, args: ToolArgs['get_packages']): Promise<ToolOutcome> {
  try {
    const venueId = args.venueId ?? ctx.draft.venueId;
    let packages = (await loadPackages(ctx, venueId)).filter((pack) => pack.active);
    if (args.packageCode) packages = packages.filter((pack) => pack.code === args.packageCode);
    if (args.guestCount) {
      packages = packages.filter((pack) => args.guestCount! >= pack.minGuests && args.guestCount! <= pack.maxGuests);
    }
    if (packages.length === 0) {
      return fail(args.packageCode ? 'That package is not offered at this venue.' : 'No matching package was found.', ctx.draft);
    }
    let addons: AddonOffer[] = [];
    if (venueId) {
      addons = await fetchServiceData<AddonOffer[]>(`${ctx.catalogUrl}/v1/venues/${venueId}/addons`).catch(() => []);
    }
    const chosen = packages.length === 1 ? packages[0] : undefined;
    if (args.guestCount && chosen && (args.guestCount < chosen.minGuests || args.guestCount > chosen.maxGuests)) {
      return fail(`Guest count must be between ${chosen.minGuests} and ${chosen.maxGuests} for ${chosen.name}.`, ctx.draft);
    }
    const draft = mergeDraft(ctx.draft, {
      ...(venueId ? { venueId } : {}),
      ...(chosen ? { packageCode: chosen.code, packageName: chosen.name } : {}),
      ...(args.guestCount ? { guestCount: args.guestCount } : {}),
    });
    return {
      result: {
        ok: true,
        packages: packages.map((pack) => ({
          packageCode: pack.code,
          name: pack.name,
          description: pack.description,
          pricePerPersonCents: pack.pricePerPersonCents,
          currency: pack.currency,
          minGuests: pack.minGuests,
          maxGuests: pack.maxGuests,
          durationMinutes: pack.durationMinutes,
        })),
        addons: addons.filter((addon) => addon.active).map((addon) => ({
          id: addon.id,
          name: addon.name,
          description: addon.description,
          unitPriceCents: addon.unitPriceCents,
          currency: addon.currency,
          pricingModel: addon.pricingModel,
        })),
      },
      draft,
      cards: [packageCard(packages, venueId)],
    };
  } catch (error) {
    return fail(friendlyHttp(error, 'Packages could not be loaded right now.'), ctx.draft);
  }
}

async function getGames(ctx: ToolContext, args: ToolArgs['get_games']): Promise<ToolOutcome> {
  try {
    let machines = await fetchServiceData<CatalogMachine[]>(`${ctx.catalogUrl}/v1/machines`);
    if (args.machineId) machines = machines.filter((machine) => machine.id === args.machineId);
    if (args.query) {
      const needle = args.query.toLowerCase();
      machines = machines.filter((machine) => machine.name.toLowerCase().includes(needle));
    }
    if (machines.length === 0) return fail('No matching game was found.', ctx.draft);
    const games = [];
    for (const machine of machines.slice(0, 12)) {
      let quoteCents: number | undefined;
      if (args.durationMinutes && machine.status === 'ACTIVE') {
        const quote = await fetchServiceData<{ amountCents: number }>(
          `${ctx.catalogUrl}/v1/machines/${machine.id}/quote?durationMinutes=${args.durationMinutes}`,
        ).catch(() => null);
        quoteCents = quote?.amountCents;
      }
      games.push({
        id: machine.id,
        name: machine.name,
        status: machine.status,
        pricePerHourCents: machine.pricePerHourCents,
        currency: machine.currency,
        ...(quoteCents ? { quoteCents, durationMinutes: args.durationMinutes } : {}),
      });
    }
    return {
      result: { ok: true, games, checkout: 'Machine booking stays on the Book page Machine tab.' },
      draft: ctx.draft,
      cards: [{ type: 'games', games }],
    };
  } catch (error) {
    return fail(friendlyHttp(error, 'Games could not be loaded right now.'), ctx.draft);
  }
}

async function checkAvailability(ctx: ToolContext, args: ToolArgs['check_booking_availability']): Promise<ToolOutcome> {
  try {
    if (!dateConfirmed(args.bookingDate, ctx)) return fail(ASK_FOR_DATE, ctx.draft);
    const venues = await loadVenues(ctx);
    const venue = venues.find((item) => item.id === args.venueId);
    if (!venue) return fail('That venue was not found or is closed.', ctx.draft);
    const today = todayInZone(venue.timezone || 'Asia/Kolkata');
    if (args.bookingDate < today) return fail('That date is in the past. Choose a later date.', ctx.draft);
    const packages = await loadPackages(ctx, venue.id);
    const pack = packages.find((item) => item.code === args.packageCode && item.active);
    if (!pack) return fail('That package is not offered at this venue.', ctx.draft);
    const availability = await fetchServiceData<PartyAvailability>(
      `${ctx.bookingUrl}/v1/party-availability?venueId=${venue.id}&packageCode=${encodeURIComponent(pack.code)}&from=${args.bookingDate}&to=${args.bookingDate}`,
    );
    const day = availability.days.find((item) => item.date === args.bookingDate);
    if (!day) return fail('Availability could not be confirmed for that date.', ctx.draft);
    if (day.state === 'UNAVAILABLE' || day.slots.every((slot) => slot.state !== 'AVAILABLE')) {
      const draft = mergeDraft(ctx.draft, {
        venueId: venue.id,
        venueName: venue.name,
        timezone: availability.timezone || venue.timezone,
        packageCode: pack.code,
        packageName: pack.name,
        date: args.bookingDate,
      });
      return fail(day.state === 'UNAVAILABLE' ? 'The venue is closed or fully unavailable on that date.' : 'No party slots are available on that date.', draft, { slots: day.slots });
    }
    const draft = mergeDraft(ctx.draft, {
      venueId: venue.id,
      venueName: venue.name,
      timezone: availability.timezone || venue.timezone,
      packageCode: pack.code,
      packageName: pack.name,
      date: args.bookingDate,
    });
    return {
      result: { ok: true, date: day.date, timezone: availability.timezone, state: day.state, slots: day.slots },
      draft,
      cards: [{ type: 'slots', date: day.date, timezone: availability.timezone, slots: day.slots }],
    };
  } catch (error) {
    return fail(friendlyHttp(error, 'Availability could not be checked right now.'), ctx.draft);
  }
}

async function calculatePrice(ctx: ToolContext, args: ToolArgs['calculate_booking_price']): Promise<ToolOutcome> {
  try {
    if (!dateConfirmed(args.bookingDate, ctx)) return fail(ASK_FOR_DATE, ctx.draft);
    const venues = await loadVenues(ctx);
    const venue = venues.find((item) => item.id === args.venueId);
    if (!venue) return fail('That venue was not found or is closed.', ctx.draft);
    const packages = await loadPackages(ctx, venue.id);
    const pack = packages.find((item) => item.code === args.packageCode && item.active);
    if (!pack) return fail('That package is not offered at this venue.', ctx.draft);
    if (args.guestCount < pack.minGuests || args.guestCount > pack.maxGuests) {
      return fail(`Guest count must be between ${pack.minGuests} and ${pack.maxGuests} for ${pack.name}.`, ctx.draft);
    }
    const today = todayInZone(venue.timezone || 'Asia/Kolkata');
    if (args.bookingDate < today) return fail('That date is in the past. Choose a later date.', ctx.draft);
    const availability = await fetchServiceData<PartyAvailability>(
      `${ctx.bookingUrl}/v1/party-availability?venueId=${venue.id}&packageCode=${encodeURIComponent(pack.code)}&from=${args.bookingDate}&to=${args.bookingDate}`,
    );
    const slot = availability.days.find((item) => item.date === args.bookingDate)?.slots.find((item) => item.clock === args.clock);
    if (!slot) return fail('That start time is not a party slot.', ctx.draft);
    if (slot.state !== 'AVAILABLE') return fail('That party slot is not available. Choose another time.', ctx.draft, { slot });
    const quote = await fetchServiceData<PartyQuote>(`${ctx.bookingUrl}/v1/party-quote`, 8_000, {
      method: 'POST',
      headers: ctx.auth.subject ? authHeaders(ctx.auth) : {},
      body: {
        venueId: venue.id,
        packageCode: pack.code,
        guestCount: args.guestCount,
        startAt: zonedStart(args.bookingDate, args.clock, venue.timezone || 'Asia/Kolkata'),
        ...(args.couponCode ? { couponCode: args.couponCode } : {}),
        ...(ctx.draft.addons?.length ? { addons: ctx.draft.addons } : {}),
      },
    });
    const draft = mergeDraft(ctx.draft, {
      venueId: venue.id,
      venueName: venue.name,
      timezone: venue.timezone,
      packageCode: pack.code,
      packageName: pack.name,
      guestCount: args.guestCount,
      date: args.bookingDate,
      clock: args.clock,
      ...(args.couponCode ? { couponCode: args.couponCode } : {}),
      quote: {
        amountCents: quote.amountCents,
        currency: quote.currency,
        packageCents: quote.packageCents,
        loyaltyDiscountCents: quote.loyaltyDiscountCents,
      },
    });
    return {
      result: {
        ok: true,
        amountCents: quote.amountCents,
        currency: quote.currency,
        packageCents: quote.packageCents,
        loyaltyDiscountCents: quote.loyaltyDiscountCents ?? 0,
        note: 'amountCents is the tax-inclusive payable total from the booking service.',
      },
      draft,
      cards: [{
        type: 'price',
        amountCents: quote.amountCents,
        currency: quote.currency,
        packageCents: quote.packageCents,
        guestCount: args.guestCount,
        date: args.bookingDate,
        clock: args.clock,
        venueName: venue.name,
        packageName: pack.name,
      }],
    };
  } catch (error) {
    return fail(friendlyHttp(error, 'The party price could not be quoted right now.'), ctx.draft);
  }
}

async function getRequirements(ctx: ToolContext, args: ToolArgs['get_booking_requirements']): Promise<ToolOutcome> {
  try {
    const rules = await fetchServiceData<Record<string, unknown>>(`${ctx.catalogUrl}/v1/booking-rules`);
    const venueId = args.venueId ?? ctx.draft.venueId;
    const packageCode = args.packageCode ?? ctx.draft.packageCode;
    let guestLimits: { minGuests: number; maxGuests: number; name: string } | null = null;
    if (packageCode) {
      const packages = await loadPackages(ctx, venueId);
      const pack = packages.find((item) => item.code === packageCode);
      if (pack) guestLimits = { minGuests: pack.minGuests, maxGuests: pack.maxGuests, name: pack.name };
    }
    return {
      result: {
        ok: true,
        bookingRules: rules,
        guestLimits,
        requiredWizardFields: ['venue', 'package', 'guestCount', 'date', 'startTime', 'firstName', 'lastName', 'phone', 'email'],
        otpRequiredAtClaimAndPay: true,
        holdCreatedAt: 'Review step in the party wizard',
        chatCreatesHold: false,
      },
      draft: ctx.draft,
      cards: [],
    };
  } catch (error) {
    return fail(friendlyHttp(error, 'Booking requirements could not be loaded right now.'), ctx.draft);
  }
}

export async function executeTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  if (!isToolName(name)) {
    return fail('That action is not allowed.', ctx.draft);
  }
  let args: unknown;
  try {
    args = parseToolArgs(name, rawArgs);
  } catch {
    return fail('Those booking details were incomplete or invalid.', ctx.draft);
  }
  switch (name as ToolName) {
    case 'get_venues':
      return getVenues(ctx, args as ToolArgs['get_venues']);
    case 'get_venue_details':
      return getVenueDetails(ctx, args as ToolArgs['get_venue_details']);
    case 'get_packages':
      return getPackages(ctx, args as ToolArgs['get_packages']);
    case 'get_games':
      return getGames(ctx, args as ToolArgs['get_games']);
    case 'check_booking_availability':
      return checkAvailability(ctx, args as ToolArgs['check_booking_availability']);
    case 'calculate_booking_price':
      return calculatePrice(ctx, args as ToolArgs['calculate_booking_price']);
    case 'get_booking_requirements':
      return getRequirements(ctx, args as ToolArgs['get_booking_requirements']);
  }
}
