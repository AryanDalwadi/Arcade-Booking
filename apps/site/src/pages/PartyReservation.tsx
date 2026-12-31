import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { furthestPartyStep, readActiveConversationId } from '../partyDraft';
import { usePartyDraft } from '../partyDraftContext';
import { readGuestSession, saveConversationDraft } from '../services/aiChatService';
import type { BookingRules, Inclusion, PackageTemplate, PartyAddonLine, PartyAvailability, PartyQuote, PartyType, TaxSnapshot, Venue, VenueAddonOffer, VenuePackage } from '@arcade/contracts';
import { api } from '../api';
import { useAuth } from '../auth';
import { OtpAuthForm } from '../components/OtpAuthForm';
import { formatMoney } from '../money';
import { payForBooking } from '../pay';
import { TaxBreakdown, taxPercent, taxRateLabel } from '../components/TaxBreakdown';

const gateway = import.meta.env.VITE_API_GATEWAY_URL || 'http://localhost:4000';
const liveHoldIds = new Set<string>();
type Step = 'venue' | 'package' | 'guests' | 'when' | 'extras' | 'info' | 'review';
type DayPeriod = 'Morning' | 'Midday' | 'Evening' | 'Late';
const bookingFlow: Array<{ id: Step; label: string }> = [
  { id: 'venue', label: 'Location' },
  { id: 'package', label: 'Package' },
  { id: 'guests', label: 'Guests' },
  { id: 'when', label: 'Date & Time' },
  { id: 'extras', label: 'Extras' },
  { id: 'info', label: 'Details' },
  { id: 'review', label: 'Review' },
];
type PartyHold = {
  id: string;
  token: string;
  expiresAt: string;
  amountCents?: number;
  currency?: string;
  lines?: PartyAddonLine[];
  loyaltyDiscountCents?: number;
  loyaltyPoints?: number;
  subtotalCents?: number;
  promotionDiscountCents?: number;
  couponDiscountCents?: number;
  couponCode?: string | null;
  promotionName?: string | null;
  payableBeforeTaxCents?: number;
  taxSnapshot?: TaxSnapshot | null;
};
type AvailabilityDay = PartyAvailability['days'][number];

type Pack = PackageTemplate | VenuePackage;

export function PartyReservation({ partyCode = '' }: { partyCode?: string }) {
  const { token } = useAuth();
  const partyDraft = usePartyDraft();
  const [params] = useSearchParams();
  const hydratedDraft = useRef(false);
  const seenPackageCode = useRef(params.get('package') || partyDraft.draft.packageCode || '');
  const [venues, setVenues] = useState<Venue[]>([]);
  const [partyTypes, setPartyTypes] = useState<PartyType[]>([]);
  const [inclusions, setInclusions] = useState<Inclusion[]>([]);
  const [defaults, setDefaults] = useState<PackageTemplate[]>([]);
  const [packages, setPackages] = useState<Pack[]>([]);
  const [availability, setAvailability] = useState<AvailabilityDay[]>([]);
  const [availabilityNote, setAvailabilityNote] = useState('');
  const [availabilityReady, setAvailabilityReady] = useState(false);
  const [addonOffers, setAddonOffers] = useState<VenueAddonOffer[]>([]);
  const [chosenAddons, setChosenAddons] = useState<AddonChoice[]>([]);
  const [quote, setQuote] = useState<PartyQuote | null>(null);
  const [redeemPoints, setRedeemPoints] = useState(0);
  const [couponCode, setCouponCode] = useState(partyDraft.draft.couponCode ?? '');
  const [couponDraft, setCouponDraft] = useState(partyDraft.draft.couponCode ?? '');
  const [acceptedCents, setAcceptedCents] = useState<number | null>(null);
  const [priceConfirm, setPriceConfirm] = useState<{ amountCents: number; currency: string; code?: string } | null>(null);
  const [usePoints, setUsePoints] = useState(false);
  const [pointOffer, setPointOffer] = useState<{ points: number; discountCents: number } | null>(null);
  const [quoteNote, setQuoteNote] = useState('');
  const [venueId, setVenueId] = useState(params.get('venue') || partyDraft.draft.venueId || '');
  const [packageCode, setPackageCode] = useState(params.get('package') || partyDraft.draft.packageCode || '');
  const [guests, setGuests] = useState(partyDraft.draft.guestCount ?? 0);
  const [cursor, setCursor] = useState(() => new Date());
  const [day, setDay] = useState(partyDraft.draft.date ?? '');
  const [time, setTime] = useState(partyDraft.draft.clock ?? '');
  const [honorName, setHonorName] = useState('');
  const [honorAge, setHonorAge] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [notes, setNotes] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [step, setStep] = useState<Step>(() => {
    if (params.get('venue') && params.get('package') && !partyDraft.draft.date) return 'when';
    return furthestPartyStep({
      venueId: params.get('venue') || partyDraft.draft.venueId,
      packageCode: params.get('package') || partyDraft.draft.packageCode,
      guestCount: partyDraft.draft.guestCount,
      date: partyDraft.draft.date,
      clock: partyDraft.draft.clock,
    });
  });
  const [period, setPeriod] = useState<DayPeriod>('Morning');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [deals, setDeals] = useState(false);
  const [arriveEarly, setArriveEarly] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [refundPolicy, setRefundPolicy] = useState('');
  const [holdSeconds, setHoldSeconds] = useState(10 * 60);
  const [hold, setHold] = useState<PartyHold | null>(null);
  const [reserving, setReserving] = useState(false);
  const [error, setError] = useState('');
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState(false);
  const [heldBookingId, setHeldBookingId] = useState('');
  const payingRef = useRef(false);
  const claimedRef = useRef(false);
  payingRef.current = paying;
  const [askAuth, setAskAuth] = useState(false);

  useEffect(() => {
    Promise.all([
      api<Venue[]>('/api/catalog/venues'),
      api<Inclusion[]>('/api/catalog/inclusions'),
      api<PackageTemplate[]>('/api/catalog/package-templates'),
      api<PartyType[]>('/api/catalog/party-types'),
    ]).then(([nextVenues, nextInclusions, nextDefaults, nextParties]) => {
      setVenues(nextVenues);
      setInclusions(nextInclusions);
      setDefaults(nextDefaults);
      setPartyTypes(nextParties);
    }).catch((reason: Error) => setError(reason.message));
    api<BookingRules>('/api/catalog/booking-rules')
      .then((rules) => setRefundPolicy(rules.refundPolicy))
      .catch(() => undefined);
    localStorage.removeItem('arcade.site.partyContact');
  }, []);

  useEffect(() => {
    if (step !== 'review' || !hold) return;
    const tick = () => setHoldSeconds(Math.max(0, Math.ceil((Date.parse(hold.expiresAt) - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [step, hold]);

  useEffect(() => {
    if (step === 'review' && holdSeconds === 0) {
      setAskAuth(false);
      setError('This reservation time ran out. Go back and choose the time again.');
    }
  }, [step, holdSeconds]);

  useEffect(() => {
    if (!venueId) {
      setPackages(defaults);
      return;
    }
    api<VenuePackage[]>(`/api/catalog/venues/${venueId}/packages`).then((nextPackages) => {
      setPackages(nextPackages);
      setPackageCode((current) => current && nextPackages.some((item) => item.code === current) ? current : '');
    }).catch((reason: Error) => setError(reason.message));
  }, [venueId, defaults]);

  const selected = packages.find((item) => item.code === packageCode) ?? null;
  const venue = venues.find((item) => item.id === venueId);
  const party = partyTypes.find((item) => item.code === partyCode);
  const locationChoices = party ? venues.filter((item) => item.partyTypeIds.includes(party.id)) : venues;

  useEffect(() => {
    if (!selected) return;
    setGuests((current) => current >= selected.minGuests && current <= selected.maxGuests ? current : selected.minGuests);
    if (seenPackageCode.current === selected.code) return;
    seenPackageCode.current = selected.code;
    setTime('');
  }, [selected]);

  useEffect(() => {
    if (hydratedDraft.current || venues.length === 0) return;
    const draft = partyDraft.draft;
    if (draft.venueId && !params.get('venue')) setVenueId(draft.venueId);
    if (draft.packageCode && !params.get('package')) setPackageCode(draft.packageCode);
    if (draft.guestCount) setGuests(draft.guestCount);
    if (draft.date) setDay(draft.date);
    if (draft.clock) setTime(draft.clock);
    if (draft.addons?.length) setChosenAddons(draft.addons);
    if (draft.couponCode) {
      setCouponCode(draft.couponCode);
      setCouponDraft(draft.couponCode);
    }
    hydratedDraft.current = true;
  }, [params, partyDraft.draft, venues.length]);

  useEffect(() => {
    if (!hydratedDraft.current || paid) return;
    setTime(partyDraft.draft.clock ?? '');
  }, [paid, partyDraft.draft.clock]);

  useEffect(() => {
    if (paid) return;
    if (!hydratedDraft.current && venues.length === 0) return;
    partyDraft.setDraft({
      venueId: venueId || undefined,
      venueName: venue?.name,
      timezone: venue?.timezone,
      packageCode: packageCode || undefined,
      packageName: selected?.name,
      guestCount: guests || undefined,
      date: day || undefined,
      clock: time || undefined,
      addons: chosenAddons.length > 0 ? chosenAddons : undefined,
      couponCode: couponCode || undefined,
      quote: quote ? {
        amountCents: quote.amountCents,
        currency: quote.currency,
        packageCents: quote.packageCents,
        loyaltyDiscountCents: quote.loyaltyDiscountCents,
      } : partyDraft.draft.quote,
    });
  }, [chosenAddons, couponCode, day, guests, packageCode, paid, quote, selected?.name, time, venue?.name, venue?.timezone, venueId]);

  const guestChoices = useMemo(() => {
    if (!selected) return [];
    return Array.from({ length: selected.maxGuests - selected.minGuests + 1 }, (_, index) => selected.minGuests + index);
  }, [selected]);

  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const now = useMemo(() => venueClock(venue?.timezone || 'Asia/Kolkata', nowTick), [venue?.timezone, nowTick]);
  const month = useMemo(() => monthBounds(cursor), [cursor]);
  const selectedDay = availability.find((item) => item.date === day);

  useEffect(() => {
    if (!venueId || !packageCode || (step !== 'when' && step !== 'extras')) return;
    let cancelled = false;
    setAvailability([]);
    setAvailabilityReady(false);
    setAvailabilityNote('');
    const load = () => {
      const path = `/api/booking/party-availability?venueId=${venueId}&packageCode=${encodeURIComponent(packageCode)}&from=${month.from}&to=${month.to}`;
      api<PartyAvailability>(path)
        .then((data) => {
          if (cancelled) return;
          setAvailability(data.days);
          setAvailabilityNote('');
          setAvailabilityReady(true);
        })
        .catch(() => {
          if (cancelled) return;
          setAvailabilityReady(true);
          setAvailabilityNote('Availability did not refresh');
        });
    };
    load();
    const timer = window.setInterval(load, 4_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [venueId, packageCode, month.from, month.to, step]);

  useEffect(() => {
    if (!venueId) {
      setAddonOffers([]);
      setChosenAddons([]);
      return;
    }
    api<VenueAddonOffer[]>(`/api/catalog/venues/${venueId}/addons`)
      .then((rows) => {
        setAddonOffers(rows);
        setChosenAddons((current) => current.filter((item) => rows.some((offer) => offer.id === item.addonId)));
      })
      .catch(() => setAddonOffers([]));
  }, [venueId]);

  const addonKey = chosenAddons.map((item) => `${item.addonId}:${item.quantity}:${item.sizeId ?? ''}:${(item.toppings ?? []).map((topping) => `${topping.toppingId}x${topping.quantity}`).join(',')}`).join('|');
  useEffect(() => {
    if (!venue || !selected || !day || !time || guests < 1) {
      setQuote(null);
      setQuoteNote('');
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api<PartyQuote>('/api/booking/party-quote', {
        method: 'POST',
        body: JSON.stringify({
          venueId: venue.id,
          packageCode: selected.code,
          guestCount: guests,
          startAt: zonedStart(day, time, venue.timezone || 'Asia/Kolkata'),
          addons: chosenAddons,
          ...(couponCode ? { couponCode } : {}),
          ...(token && redeemPoints > 0 ? { redeemPoints } : {}),
        }),
      }, token).then((next) => {
        if (cancelled) return;
        setQuote(next);
        setQuoteNote('');
      }).catch((reason: Error) => {
        if (cancelled) return;
        setQuote(null);
        setQuoteNote(reason.message);
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [venue, selected, day, time, guests, addonKey, token, couponCode, redeemPoints]);

  const billGross = quote ? (quote.payableBeforeTaxCents ?? quote.amountCents) + quote.loyaltyDiscountCents : 0;
  const billPackage = quote?.packageCents ?? 0;
  useEffect(() => {
    if (!token) {
      setPointOffer(null);
      return;
    }
    if (!billGross || !selected || !venue) return;
    let cancelled = false;
    const addonCents = Math.max(0, billGross - billPackage);
    api<{ availablePoints: number }>('/api/loyalty/me', {}, token)
      .then((me) => {
        if (cancelled || me.availablePoints < 100) return null;
        return api<{ points: number; discountCents: number }>('/api/loyalty/preview', {
          method: 'POST',
          body: JSON.stringify({
            packageCents: billPackage,
            addonCents,
            packageCode: selected.code,
            addonIds: [...new Set(chosenAddons.map((item) => item.addonId))],
            venueId: venue.id,
            bookingKind: 'PARTY',
            redeemPoints: me.availablePoints,
            couponCents: (quote?.promotionDiscountCents ?? 0) + (quote?.couponDiscountCents ?? 0),
          }),
        }, token);
      })
      .then((priced) => {
        if (cancelled) return;
        setPointOffer(priced && priced.points > 0 ? { points: priced.points, discountCents: priced.discountCents } : null);
      })
      .catch(() => {
        if (!cancelled) setPointOffer(null);
      });
    return () => {
      cancelled = true;
    };
  }, [token, billGross, billPackage, selected, venue, addonKey, chosenAddons, quote]);

  useEffect(() => {
    if (!usePoints || !pointOffer) return;
    if (redeemPoints !== pointOffer.points) setRedeemPoints(pointOffer.points);
  }, [usePoints, pointOffer, redeemPoints]);

  useEffect(() => {
    if (!selectedDay || !time) return;
    const slot = selectedDay.slots.find((item) => item.clock === time);
    if (slot && slot.state !== 'AVAILABLE') setTime('');
  }, [selectedDay, time]);

  useEffect(() => {
    if (day && day < now.date) {
      setDay('');
      setTime('');
    }
  }, [day, now.date]);

  const total = selected ? selected.pricePerPersonCents * guests : 0;

  function changeAddon(offer: VenueAddonOffer, quantity: number) {
    setChosenAddons((current) => {
      const previous = current.find((item) => item.addonId === offer.id && !item.sizeId);
      const rest = current.filter((item) => !(item.addonId === offer.id && !item.sizeId));
      if (quantity <= 0) return rest;
      const capped = offer.pricingModel === 'PER_UNIT'
        ? Math.min(offer.maxQty, Math.max(offer.minQty, quantity))
        : 1;
      return [...rest, { addonId: offer.id, quantity: capped, toppings: previous?.toppings ?? [] }];
    });
  }

  function setSizeQuantity(offer: VenueAddonOffer, sizeId: string, quantity: number) {
    setChosenAddons((current) => {
      const previous = current.find((item) => item.addonId === offer.id && item.sizeId === sizeId);
      const rest = current.filter((item) => !(item.addonId === offer.id && item.sizeId === sizeId));
      if (quantity <= 0) return rest;
      const max = offer.pricingModel === 'PER_UNIT' ? offer.maxQty : 20;
      return [...rest, { addonId: offer.id, quantity: Math.min(max, quantity), sizeId, toppings: previous?.toppings ?? [] }];
    });
  }

  function changeTopping(offer: VenueAddonOffer, toppingId: string, quantity: number, sizeId?: string) {
    setChosenAddons((current) => current.map((item) => {
      if (item.addonId !== offer.id || item.sizeId !== sizeId) return item;
      const topping = offer.toppings.find((choice) => choice.id === toppingId);
      const capped = Math.min(topping?.maxQty ?? 1, Math.max(0, quantity));
      const toppings = (item.toppings ?? []).filter((choice) => choice.toppingId !== toppingId);
      return { ...item, toppings: capped > 0 ? [...toppings, { toppingId, quantity: capped }] : toppings };
    }));
  }

  function toppingRoom(topping: { id: string; name: string; maxQty: number }, current: number, skip?: { addonId: string; sizeId?: string }) {
    const key = topping.name.trim().toLowerCase();
    const usedElsewhere = chosenAddons.reduce((sum, item) => {
      if (skip && item.addonId === skip.addonId && item.sizeId === skip.sizeId) return sum;
      const row = addonOffers.find((offer) => offer.id === item.addonId);
      return sum + (item.toppings ?? []).reduce((inner, choice) => {
        const match = row?.toppings.find((candidate) => candidate.id === choice.toppingId);
        return match && match.name.trim().toLowerCase() === key ? inner + choice.quantity : inner;
      }, 0);
    }, 0);
    const remaining = quote?.offers.flatMap((offer) => offer.toppings).find((item) => item.toppingId === topping.id)?.remaining;
    const room = remaining == null ? topping.maxQty : Math.max(0, remaining - usedElsewhere);
    return Math.min(topping.maxQty, Math.max(current, room));
  }

  const inclusionNames = inclusions.filter((item) => selected?.inclusionIds.includes(item.id));

  function stepReady(current: Step) {
    if (current === 'venue') return Boolean(venueId);
    if (current === 'package') return Boolean(selected);
    if (current === 'guests') return Boolean(selected) && guests >= (selected?.minGuests ?? 1);
    if (current === 'when') return Boolean(day && time);
    if (current === 'extras') return Boolean(day && time && quote && !quoteNote && honorName.trim() && honorAge);
    if (current === 'info') return contactReady({ firstName, lastName, phone, email });
    return Boolean(hold);
  }

  function canReach(target: Step) {
    if (target === 'review') return step === 'review';
    const index = bookingFlow.findIndex((item) => item.id === target);
    for (let place = 0; place < index; place += 1) {
      if (!stepReady(bookingFlow[place]!.id)) return false;
    }
    return true;
  }

  async function goTo(target: Step) {
    if (target === step || !canReach(target)) return;
    if (step === 'review') {
      await backFromReview();
      if (target !== 'info') setStep(target);
      return;
    }
    setError('');
    setFieldErrors({});
    setStep(target);
  }

  function goNext() {
    const index = bookingFlow.findIndex((item) => item.id === step);
    const next = bookingFlow[index + 1]?.id;
    if (!next || next === 'info' || next === 'review' || !stepReady(step)) return;
    setError('');
    setFieldErrors({});
    setStep(next);
  }

  function openInformation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step !== 'extras') return;
    const nextErrors = guestOfHonorErrors(honorName, honorAge);
    setFieldErrors(nextErrors);
    if (!selected || !venue || !day || time === '') {
      setError('Choose a date and time first.');
      return;
    }
    if (!quote || quoteNote) {
      setError(quoteNote || 'Wait for the price to finish updating.');
      return;
    }
    if (nextErrors.honorName || nextErrors.honorAge) {
      setError('Enter the guest of honor name and age to continue.');
      return;
    }
    setFieldErrors({});
    setError('');
    setStep('info');
  }

  function partyBody(points = redeemPoints, code = couponCode) {
    return {
      venueId: venue!.id,
      packageCode: selected!.code,
      guestCount: guests,
      startAt: zonedStart(day, time, venue!.timezone || 'Asia/Kolkata'),
      addons: chosenAddons,
      ...(email ? { customerEmail: email } : {}),
      ...(code ? { couponCode: code } : {}),
      ...(token && points > 0 ? { redeemPoints: points } : {}),
    };
  }

  async function openReview(event?: FormEvent<HTMLFormElement>, force = false) {
    event?.preventDefault();
    if (!selected || !venue || !day || !time || reserving) return;
    const nextErrors = contactFieldErrors({ firstName, lastName, phone, email });
    setFieldErrors(nextErrors);
    if (nextErrors.firstName || nextErrors.lastName || nextErrors.phone || nextErrors.email) {
      setError('Check the highlighted fields and try again.');
      return;
    }
    setError('');
    setReserving(true);
    try {
      const preview = await api<PartyQuote>('/api/booking/party-quote', {
        method: 'POST',
        body: JSON.stringify(partyBody()),
      }, token);
      if (!force && acceptedCents != null && preview.amountCents > acceptedCents) {
        setPriceConfirm({ amountCents: preview.amountCents, currency: preview.currency });
        return;
      }
      const created = await api<PartyHold>('/api/booking/party-holds', {
        method: 'POST',
        body: JSON.stringify(partyBody()),
      }, token);
      claimedRef.current = false;
      setHeldBookingId('');
      setHold(created);
      setCouponDraft(couponCode);
      setAcceptedCents(created.amountCents ?? preview.amountCents);
      setPriceConfirm(null);
      setHoldSeconds(Math.max(0, Math.ceil((Date.parse(created.expiresAt) - Date.now()) / 1000)));
      setStep('review');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'That time could not be held.');
    } finally {
      setReserving(false);
    }
  }

  async function applyPoints(points: number) {
    if (!selected || !venue || !day || !time || !token) return;
    if (!hold) {
      setRedeemPoints(points);
      setUsePoints(points > 0);
      setError('');
      return;
    }
    const current = hold;
    setError('');
    setReserving(true);
    try {
      const created = await api<PartyHold>('/api/booking/party-holds', {
        method: 'POST',
        body: JSON.stringify({
          ...partyBody(points),
          replaceHoldId: current.id,
          replaceHoldToken: current.token,
        }),
      }, token);
      await releasePartyHold(current);
      liveHoldIds.delete(current.id);
      claimedRef.current = false;
      liveHoldIds.add(created.id);
      setHold(created);
      setAcceptedCents(created.amountCents ?? null);
      setRedeemPoints(points);
      setUsePoints(points > 0);
      setHoldSeconds(Math.max(0, Math.ceil((Date.parse(created.expiresAt) - Date.now()) / 1000)));
    } catch (reason) {
      setUsePoints((current.loyaltyPoints ?? 0) > 0);
      setError(reason instanceof Error ? reason.message : 'Points could not be applied.');
    } finally {
      setReserving(false);
    }
  }

  async function applyCoupon(code: string, force = false) {
    if (!selected || !venue || !day || !time) return;
    if (!hold) {
      setError('');
      setReserving(true);
      try {
        if (code) {
          await api<PartyQuote>('/api/booking/party-quote', {
            method: 'POST',
            body: JSON.stringify(partyBody(redeemPoints, code)),
          }, token);
        }
        setCouponCode(code);
        setCouponDraft(code);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'That code could not be applied.');
      } finally {
        setReserving(false);
      }
      return;
    }
    const current = hold;
    setError('');
    setReserving(true);
    try {
      const preview = await api<PartyQuote>('/api/booking/party-quote', {
        method: 'POST',
        body: JSON.stringify(partyBody(redeemPoints, code)),
      }, token);
      if (!force && (current.amountCents ?? 0) < preview.amountCents) {
        setCouponDraft(code);
        setPriceConfirm({ amountCents: preview.amountCents, currency: preview.currency, code });
        return;
      }
      const created = await api<PartyHold>('/api/booking/party-holds', {
        method: 'POST',
        body: JSON.stringify({
          ...partyBody(redeemPoints, code),
          replaceHoldId: current.id,
          replaceHoldToken: current.token,
        }),
      }, token);
      await releasePartyHold(current);
      liveHoldIds.delete(current.id);
      liveHoldIds.add(created.id);
      setHold(created);
      setCouponCode(code);
      setCouponDraft(code);
      setAcceptedCents(created.amountCents ?? preview.amountCents);
      setPriceConfirm(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'That code could not be applied.');
    } finally {
      setReserving(false);
    }
  }

  async function backFromReview() {
    const current = hold;
    claimedRef.current = false;
    if (current) {
      liveHoldIds.delete(current.id);
      setHold(null);
      await releasePartyHold(current);
    }
    setError('');
    setStep('info');
  }

  async function openPayment(event?: FormEvent) {
    event?.preventDefault();
    if (holdSeconds <= 0) {
      setAskAuth(false);
      setError('This reservation time ran out. Go back and choose the time again.');
      return;
    }
    if (!acceptTerms) {
      setError('Accept the terms and refund policy before payment.');
      return;
    }
    if (!selected || !venue || !day || !time || guests < 1) return;
    if (paying || paid) return;
    const fromPopup = event?.currentTarget instanceof HTMLFormElement;
    const sessionToken = token || localStorage.getItem('arcade.site.token');
    if (!sessionToken && !fromPopup) {
      setAskAuth(true);
      setError('');
      return;
    }
    setPaying(true);
    setError('');
    try {
      const session = await ensureSession();
      setAskAuth(false);
      const bookingId = heldBookingId || await claimHold(session);
      await payForBooking(bookingId, session, {
        name: `${firstName} ${lastName}`.trim(),
        email,
        contact: phone,
        description: `${selected.name} party at ${venue.name}`,
      });
      setPaid(true);
      partyDraft.clearDraft();
      const conversationId = readActiveConversationId();
      if (conversationId) {
        void saveConversationDraft(conversationId, {}, token, readGuestSession()).catch(() => undefined);
      }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Payment failed';
      setError(message === 'Checkout closed' ? 'Payment window closed. You can open it again.' : message);
    } finally {
      setPaying(false);
    }
  }

  async function ensureSession() {
    if (token) return token;
    const saved = localStorage.getItem('arcade.site.token');
    if (!saved) throw new Error('Sign in with mobile OTP to pay.');
    return saved;
  }

  async function claimHold(session: string) {
    if (!hold || holdSeconds <= 0) throw new Error('This reservation time ran out. Go back and choose the time again.');
    const created = await api<{ id: string }>(`/api/booking/party-holds/${hold.id}/claim`, {
      method: 'POST',
      body: JSON.stringify({ token: hold.token }),
    }, session);
    claimedRef.current = true;
    setHeldBookingId(created.id);
    return created.id;
  }

  if (step === 'info') {
    return (
      <form onSubmit={openReview} autoComplete="off" noValidate className="mx-auto max-w-5xl">
        <BookingStepper current={step} canReach={canReach} onPick={(target) => void goTo(target)} />
        <StepArrows kicker={venue?.name ?? 'Party'} title="Your information" onBack={() => void goTo('extras')} nextLabel="Continue" nextDisabled={reserving} nextType="submit" />
        <div className="rounded-3xl border border-line bg-panel p-6 md:p-8">
        <p className="text-sm text-muted">Please enter your contact information. An email address is required for a confirmation receipt. You will review the reservation on the next page.</p>
        <div className="mt-6 space-y-4 border-t border-line pt-6">
          <ContactField label="First name" value={firstName} onChange={(value) => { setFirstName(value); setFieldErrors((current) => ({ ...current, firstName: '' })); }} required error={fieldErrors.firstName} />
          <ContactField label="Last name" value={lastName} onChange={(value) => { setLastName(value); setFieldErrors((current) => ({ ...current, lastName: '' })); }} required error={fieldErrors.lastName} />
          <ContactField label="Phone number" value={phone} onChange={(value) => { setPhone(value.replace(/\D/g, '').slice(0, 10)); setFieldErrors((current) => ({ ...current, phone: '' })); }} required error={fieldErrors.phone} inputMode="numeric" maxLength={10} />
          <ContactField label="E-mail" value={email} onChange={(value) => { setEmail(value); setFieldErrors((current) => ({ ...current, email: '' })); }} type="email" required error={fieldErrors.email} />
        </div>
        <label className="mt-6 flex items-start gap-3 text-sm">
          <input type="checkbox" checked={deals} onChange={(event) => setDeals(event.target.checked)} className="mt-1" />
          <span>Yes! I want to receive exclusive deals and promotions via SMS, WhatsApp or email. I understand that I can opt out at any time.</span>
        </label>
        {error && <p className="mt-4 text-sm text-danger">{error}</p>}
        {priceConfirm && (
          <div className="mt-4 rounded-2xl border border-line p-4 text-sm">
            <p>The new total is {formatMoney(priceConfirm.amountCents, priceConfirm.currency)}. Save it only if you want the higher price.</p>
            <button type="button" className="mt-3 rounded-full bg-mint px-4 py-2 font-semibold text-mint-ink" onClick={() => void openReview(undefined, true)}>Save the higher price</button>
          </div>
        )}
        <div className="mt-8 flex items-center justify-between gap-3 border-t border-line pt-6">
          <button type="button" onClick={() => void goTo('extras')} className="rounded-full border border-line px-5 py-3 text-sm font-semibold">Back</button>
          <button type="submit" disabled={reserving} className="rounded-full bg-mint px-5 py-3 font-semibold text-mint-ink disabled:opacity-60">{reserving ? 'Holding this time…' : 'Continue'}</button>
        </div>
        </div>
      </form>
    );
  }

  if (step === 'review' && selected && venue) {
    const end = minutesClock(clockMinutes(time) + selected.durationMinutes);
    const shownTotal = hold?.amountCents ?? quote?.amountCents ?? total;
    const taxSnapshot = hold?.taxSnapshot ?? quote?.taxSnapshot ?? null;
    return (
      <section className="mx-auto max-w-5xl space-y-6">
        <BookingStepper current={step} canReach={canReach} onPick={(target) => void goTo(target)} />
        <StepArrows kicker={venue.name} title={`Hello ${firstName}`} onBack={() => void backFromReview()} nextDisabled />
        <p className="rounded-2xl border border-line bg-panel px-4 py-3 text-center text-sm">
          Please note that you have <span className="font-display text-mint">{formatHold(holdSeconds)}</span> minutes to complete the reservation.
        </p>
        <div className="rounded-3xl border border-line bg-panel p-6 md:p-8">
          <p className="text-sm text-muted">Review your reservation below, then continue to payment. A confirmation will use <span className="text-ink">{email}</span>.</p>
          <h2 className="mt-8 font-display text-xl">Customer details</h2>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[140px_1fr]">
            <dt className="text-muted">Name</dt><dd>{firstName} {lastName}</dd>
            <dt className="text-muted">Phone number</dt><dd>{phone}</dd>
            <dt className="text-muted">E-mail</dt><dd>{email}</dd>
          </dl>
          <h2 className="mt-8 font-display text-xl">Reservation information</h2>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[140px_1fr]">
            <dt className="text-muted">Where</dt>
            <dd>
              <span className="font-semibold">{venue.name}</span>
              <br />{[venue.mall, venue.address, venue.city].filter(Boolean).join(', ')}
            </dd>
            <dt className="text-muted">Date</dt><dd className="font-semibold">{longDate(day)}</dd>
            <dt className="text-muted">Time</dt><dd className="font-semibold">{clockLabel(time)} - {clockLabel(end)}</dd>
            <dt className="text-muted">Party details</dt><dd className="font-semibold">{guests} x {selected.name}</dd>
            <dt className="text-muted">Package</dt>
            <dd>{formatMoney(quote?.packageCents ?? total, hold?.currency || selected.currency)}</dd>
            {(hold?.lines ?? quote?.lines ?? []).map((line) => (
              <span key={`${line.addonId}:${line.name}`} className="contents">
                <dt className="text-muted">{line.name}</dt>
                <dd>{line.quantity} × {formatMoney(line.unitPriceCents, line.currency)} · {formatMoney(line.lineTotalCents, line.currency)}</dd>
              </span>
            ))}
            {hold?.promotionName && (hold.promotionDiscountCents ?? 0) > 0 && (
              <span className="contents">
                <dt className="text-muted">{hold.promotionName}</dt>
                <dd className="font-semibold text-mint">−{formatMoney(hold.promotionDiscountCents ?? 0, hold.currency || selected.currency)}</dd>
              </span>
            )}
            <span className="contents">
              <dt className="text-muted">Coupon</dt>
              <dd>
                <div className="flex flex-wrap gap-2">
                  <input value={couponDraft} onChange={(event) => setCouponDraft(event.target.value.toUpperCase())} placeholder="Code" className="rounded-2xl border border-line bg-void px-3 py-2" autoComplete="off" />
                  <button type="button" disabled={reserving} onClick={() => void applyCoupon(couponDraft.trim())} className="rounded-full border border-line px-4 py-2 text-sm">Apply</button>
                  {couponCode && <button type="button" disabled={reserving} onClick={() => void applyCoupon('')} className="text-sm text-muted">Remove</button>}
                </div>
                {(quote?.publicOffers ?? []).map((offer) => (
                  <p key={offer.id} className="mt-2 text-mint">{offer.name} · −{formatMoney(offer.discountCents, hold?.currency || selected.currency)}</p>
                ))}
              </dd>
            </span>
            {(hold?.couponDiscountCents ?? 0) > 0 && (
              <span className="contents">
                <dt className="text-muted">{hold?.couponCode}</dt>
                <dd className="font-semibold text-mint">−{formatMoney(hold?.couponDiscountCents ?? 0, hold?.currency || selected.currency)}</dd>
              </span>
            )}
            {token && pointOffer && (
              <span className="contents">
                <dt className="text-muted">Reward points</dt>
                <dd>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={usePoints}
                      disabled={reserving}
                      onChange={(event) => {
                        const next = event.target.checked;
                        setUsePoints(next);
                        void applyPoints(next ? pointOffer.points : 0);
                      }}
                    />
                    <span>Use {pointOffer.points} reward points (−{formatMoney(pointOffer.discountCents, hold?.currency || selected.currency)})</span>
                  </label>
                </dd>
              </span>
            )}
            {(hold?.loyaltyDiscountCents ?? quote?.loyaltyDiscountCents ?? 0) > 0 && (
              <span className="contents">
                <dt className="text-muted">Reward discount</dt>
                <dd className="font-semibold text-mint">−{formatMoney(hold?.loyaltyDiscountCents ?? quote?.loyaltyDiscountCents ?? 0, hold?.currency || selected.currency)}</dd>
              </span>
            )}
            {taxSnapshot && (
              <span className="contents">
                <dt className="text-muted">Taxable amount</dt>
                <dd>{formatMoney(taxSnapshot.taxablePaise, hold?.currency || selected.currency)}</dd>
                <dt className="text-muted">GST</dt>
                <dd>GST {taxPercent(taxSnapshot.gstRateBps)} applies to this taxable amount after discounts.</dd>
                {taxSnapshot.intraState ? (
                  <>
                    <dt className="text-muted">{taxRateLabel('CGST', taxSnapshot.cgstRateBps)}</dt>
                    <dd>{formatMoney(taxSnapshot.cgstPaise, hold?.currency || selected.currency)}</dd>
                    <dt className="text-muted">{taxRateLabel('SGST', taxSnapshot.sgstRateBps)}</dt>
                    <dd>{formatMoney(taxSnapshot.sgstPaise, hold?.currency || selected.currency)}</dd>
                  </>
                ) : (
                  <>
                    <dt className="text-muted">{taxRateLabel('IGST', taxSnapshot.igstRateBps)}</dt>
                    <dd>{formatMoney(taxSnapshot.igstPaise, hold?.currency || selected.currency)}</dd>
                  </>
                )}
              </span>
            )}
            <dt className="text-muted">Total</dt>
            <dd className="font-semibold">{formatMoney(shownTotal, hold?.currency || selected.currency)}</dd>
            {honorName && <><dt className="text-muted">Guest of honor</dt><dd>{honorName}{honorAge ? `, age ${honorAge}` : ''}</dd></>}
          </dl>
          {refundPolicy && (
            <div className="mt-8">
              <h2 className="font-display text-xl">Refund policy</h2>
              <p className="mt-2 whitespace-pre-wrap text-sm text-muted">{refundPolicy}</p>
            </div>
          )}
          <label className="mt-6 flex items-start gap-3 text-sm">
            <input type="checkbox" checked={arriveEarly} onChange={(event) => setArriveEarly(event.target.checked)} className="mt-1" />
            <span>To ensure your group has the best experience please arrive 10–15 minutes prior to your requested start time.</span>
          </label>
          <label className="mt-4 flex items-start gap-3 text-sm">
            <input type="checkbox" checked={acceptTerms} onChange={(event) => setAcceptTerms(event.target.checked)} className="mt-1" />
            <span>I accept the privacy policy, terms and conditions, and refund policy.</span>
          </label>
          {error && !askAuth && <p className="mt-4 text-sm text-danger">{error}</p>}
          {priceConfirm && (
            <div className="mt-4 rounded-2xl border border-line p-4 text-sm">
              <p>The new total is {formatMoney(priceConfirm.amountCents, priceConfirm.currency)}. The old price stays until you confirm.</p>
              <button type="button" className="mt-3 rounded-full bg-mint px-4 py-2 font-semibold text-mint-ink" onClick={() => void applyCoupon(priceConfirm.code ?? '', true)}>Save the higher price</button>
            </div>
          )}
          {paid && <p className="mt-4 text-sm text-mint">Payment received. <Link to="/account/bookings" className="underline">My bookings</Link></p>}
          {!paid && (
            <div className="mt-8 flex items-center justify-between gap-3">
              <button type="button" onClick={() => void backFromReview()} className="rounded-full border border-line px-6 py-3 text-sm font-semibold">Back</button>
              <button type="button" disabled={paying || holdSeconds <= 0} onClick={() => void openPayment()} className="rounded-full bg-mint px-6 py-3 font-semibold text-mint-ink">
                {paying ? 'Opening Razorpay…' : holdSeconds <= 0 ? 'Time ran out' : 'Proceed to payment'}
              </button>
            </div>
          )}
          {askAuth && !token && (
            <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="pay-login-title">
              <div className="w-full max-w-md rounded-3xl border border-line bg-panel p-6">
                <div className="flex items-start justify-between gap-4">
                  <h2 id="pay-login-title" className="font-display text-3xl">Sign in</h2>
                  <button type="button" onClick={() => { setAskAuth(false); setError(''); }} className="text-sm text-muted" aria-label="Close">Close</button>
                </div>
                <p className="mt-2 text-sm">Time left to pay: <span className="font-display text-mint">{formatHold(holdSeconds)}</span></p>
                <div className="mt-5">
                  <OtpAuthForm title="" submitLabel="Verify and continue" onSuccess={() => { setAskAuth(false); void openPayment(); }} />
                </div>
                {error && <p className="mt-3 text-sm text-danger">{error}</p>}
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }

  const earlier = bookingFlow[Math.max(0, bookingFlow.findIndex((item) => item.id === step) - 1)]?.id;
  const showPackage = Boolean(selected) && step !== 'venue';
  const showPartySize = Boolean(selected) && guests > 0 && step !== 'venue' && step !== 'package';
  const periodSlots = selectedDay?.slots.filter((slot) => periodOf(slot.clock) === period) ?? [];

  return (
    <form onSubmit={openInformation} noValidate className={`mx-auto items-start gap-6 ${step === 'when' ? 'max-w-5xl' : 'grid max-w-6xl lg:grid-cols-[1.4fr_0.8fr]'}`}>
      <div className="space-y-6">
        <BookingStepper current={step} canReach={canReach} onPick={(target) => void goTo(target)} />
        <StepArrows
          kicker={party?.title ?? selected?.name ?? venue?.name ?? 'Party booking'}
          title={stepTitle(step)}
          onBack={earlier && earlier !== 'review' ? () => void goTo(earlier) : undefined}
          onNext={step === 'extras' ? undefined : goNext}
          nextType={step === 'extras' ? 'submit' : 'button'}
          nextDisabled={step === 'extras' ? false : !stepReady(step)}
          nextLabel={step === 'extras' ? 'Continue' : 'Next'}
        />

        {step === 'venue' && (
          <section className="rounded-3xl border border-line bg-panel p-6">
            <label className="grid gap-2 text-sm">
              <span className="font-semibold">Book a party at</span>
              <select value={venueId} onChange={(event) => { setVenueId(event.target.value); setDay(''); setTime(''); }} className="rounded-xl border border-line bg-void px-3 py-3" required>
                <option value="">Please select</option>
                {locationChoices.map((item) => (
                  <option key={item.id} value={item.id}>{[item.name, item.city].filter(Boolean).join(' · ')}</option>
                ))}
              </select>
            </label>
          </section>
        )}

        {step === 'package' && (
          <section className="rounded-3xl border border-line bg-panel p-6">
            <div className="grid gap-3 md:grid-cols-3">
              {packages.map((pack) => {
                const active = pack.code === packageCode;
                return (
                  <button key={pack.code} type="button" onClick={() => setPackageCode(pack.code)} className={`rounded-2xl border p-4 text-left ${active ? 'border-mint bg-void' : 'border-line'}`}>
                    <p className="font-display text-xl text-mint">{pack.name}</p>
                    <p className="mt-2 font-display text-3xl">{formatMoney(pack.pricePerPersonCents, pack.currency)}</p>
                    <p className="text-xs text-muted">per guest · {pack.durationMinutes} min</p>
                    <ul className="mt-3 space-y-1 text-sm text-muted">
                      {inclusions.filter((item) => pack.inclusionIds.includes(item.id)).map((item) => <li key={item.id}>{item.name}</li>)}
                    </ul>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {step === 'guests' && selected && (
          <section className="rounded-3xl border border-line bg-panel p-6">
            <p className="text-sm text-muted">Include everyone attending. This package is for {selected.minGuests} to {selected.maxGuests} guests.</p>
            <div className="mt-4 grid grid-cols-5 gap-2 sm:grid-cols-10">
              {guestChoices.map((count) => (
                <button key={count} type="button" onClick={() => setGuests(count)} className={`rounded-lg py-2 text-sm font-semibold ${count === guests ? 'bg-mint text-mint-ink' : 'border border-line'}`}>
                  {count}
                </button>
              ))}
            </div>
          </section>
        )}

        {(step === 'venue' || step === 'package' || step === 'guests') && (
          <div className="flex items-center justify-between gap-3">
            <button type="button" disabled={!earlier} onClick={() => earlier && void goTo(earlier)} className="rounded-full border border-line px-6 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40">
              Back
            </button>
            <button type="button" disabled={!stepReady(step)} onClick={goNext} className="rounded-full bg-violet px-6 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">
              Next
            </button>
          </div>
        )}

        {step === 'when' && (
          <section>
            {!availabilityReady && <p className="mb-3 text-sm text-muted">Loading availability…</p>}
            {availabilityNote && <p className="mb-3 text-sm text-warn">{availabilityNote}</p>}
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <div className="rounded-3xl border border-line bg-panel p-4">
                <MonthCalendar
                  cursor={cursor}
                  selected={day}
                  today={now.date}
                  days={availability}
                  onCursor={setCursor}
                  onSelect={(value) => {
                    setDay(value);
                    setTime('');
                    const nextDay = availability.find((item) => item.date === value);
                    const open = nextDay?.slots.find((slot) => slot.state === 'AVAILABLE');
                    if (open) setPeriod(periodOf(open.clock));
                  }}
                />
                <AvailabilityLegend />
              </div>
              <div className="rounded-3xl border border-line bg-panel p-4">
                <div className="grid grid-cols-4 gap-2">
                  {(['Morning', 'Midday', 'Evening', 'Late'] as DayPeriod[]).map((name) => (
                    <button key={name} type="button" onClick={() => setPeriod(name)} className={`rounded-full px-2 py-2 text-xs font-semibold ${period === name ? 'bg-violet text-white' : 'border border-line text-muted'}`}>
                      {name}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-center text-[11px] text-muted">{periodHint(period)}</p>
                {!day && <p className="mt-6 text-center text-sm text-muted">Choose a date to see start times.</p>}
                {day && !selectedDay && <p className="mt-6 text-center text-sm text-muted">Loading availability…</p>}
                {selectedDay && periodSlots.length === 0 && <p className="mt-6 text-center text-sm text-muted">No party start in this part of the day.</p>}
                <div className="mt-4 grid gap-2">
                  {periodSlots.map((slot) => {
                    const open = slot.state === 'AVAILABLE';
                    const picked = time === slot.clock;
                    return (
                      <button
                        key={slot.clock}
                        type="button"
                        disabled={!open}
                        onClick={() => setTime(slot.clock)}
                        className={`grid grid-cols-[1fr_auto] items-center gap-3 rounded-2xl border px-4 py-3 text-left ${picked ? 'border-white bg-white text-void' : 'border-line'} ${open ? '' : 'text-muted'}`}
                      >
                        <span>
                          <span className="block font-display text-lg">{clockLabel(slot.clock)}</span>
                          <span className={`mt-1 block text-xs ${picked ? 'text-void/70' : 'text-muted'}`}>{slotStatusLabel(slot.state)}</span>
                        </span>
                        {selected && <span className="text-right text-sm font-semibold">{formatMoney(selected.pricePerPersonCents, selected.currency)}<span className={`block text-[11px] font-normal ${picked ? 'text-void/70' : 'text-muted'}`}>per guest</span></span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-full border border-line bg-panel px-4 py-3">
              <button type="button" onClick={() => void goTo('guests')} className="rounded-full border border-line px-5 py-2 text-sm font-semibold">Back</button>
              <p className="text-sm">{time ? `1 time selected · ${clockLabel(time)}` : '0 times selected'}</p>
              <button type="button" disabled={!stepReady('when')} onClick={goNext} className="rounded-full bg-violet px-5 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">Continue</button>
            </div>
          </section>
        )}

        {step === 'extras' && addonOffers.length > 0 && (
          <section>
            <h2 className="font-display text-xl">Add extras</h2>
            <p className="mt-1 text-sm text-muted">Optional. The price updates from the venue before you continue.</p>
            <div className="mt-3 space-y-6">
              {groupAddons(addonOffers).map((group) => (
                <div key={group.category}>
                  <h3 className="text-sm font-semibold text-muted">{group.category}</h3>
                  <div className="mt-2 grid gap-3">
                    {group.items.map((offer) => {
                      const chosen = chosenAddons.find((item) => item.addonId === offer.id && !item.sizeId);
                      const availability = quote?.offers.find((item) => item.addonId === offer.id);
                      const blocked = Boolean(availability?.reason) && !chosenAddons.some((item) => item.addonId === offer.id);
                      return (
                        <article key={offer.id} className="rounded-2xl border border-line p-4">
                          <div className="flex gap-3">
                            {offer.imageUrl && <img src={offer.imageUrl} alt="" className="size-16 rounded-xl object-cover" />}
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold">{offer.name}</p>
                              <p className="text-sm text-mint">{addonPriceSentence(offer)}</p>
                              {offer.description && <p className="mt-1 text-sm text-muted">{offer.description}</p>}
                              {availability?.reason && <p className="mt-1 text-sm text-warn">{availability.reason}</p>}
                              {availability && availability.remaining !== null && !availability.reason && (
                                <p className="mt-1 text-xs text-muted">{availability.remaining} left that day</p>
                              )}
                            </div>
                          </div>
                          {(offer.sizes ?? []).length > 0 && (
                            <div className="mt-3 grid gap-3">
                              {offer.sizes.map((size) => {
                                const picked = chosenAddons.find((item) => item.addonId === offer.id && item.sizeId === size.id);
                                const quantity = picked?.quantity ?? 0;
                                const max = offer.pricingModel === 'PER_UNIT' ? offer.maxQty : 20;
                                const sizeLeft = availability?.sizes.find((item) => item.sizeId === size.id)?.remaining;
                                const otherSizes = chosenAddons.filter((item) => item.addonId === offer.id && item.sizeId !== size.id).reduce((sum, item) => sum + item.quantity, 0);
                                const pizzaRoom = availability?.remaining == null ? max : Math.max(0, availability.remaining - otherSizes);
                                const cap = Math.min(max, pizzaRoom, sizeLeft ?? max);
                                return (
                                  <div key={size.id}>
                                    <div className="flex items-center justify-between gap-3 text-sm">
                                      <span>{size.name} · {formatMoney(size.priceCents, offer.currency)}{sizeLeft != null ? ` · ${sizeLeft} left` : ''}</span>
                                      <span className="flex items-center gap-2">
                                        <button type="button" className="rounded-lg border border-line px-3 py-1 disabled:text-muted" disabled={blocked || !day || !time} onClick={() => setSizeQuantity(offer, size.id, quantity - 1)}>-</button>
                                        <span className="min-w-6 text-center">{quantity}</span>
                                        <button type="button" className="rounded-lg border border-line px-3 py-1 disabled:text-muted" disabled={blocked || !day || !time || quantity >= cap} onClick={() => setSizeQuantity(offer, size.id, quantity + 1)}>+</button>
                                      </span>
                                    </div>
                                    {picked && (offer.toppings ?? []).length > 0 && (
                                      <div className="mt-2 grid gap-2 pl-3">
                                        {offer.toppings.map((topping) => {
                                          const extra = picked.toppings?.find((item) => item.toppingId === topping.id);
                                          const toppingCap = toppingRoom(topping, extra?.quantity ?? 0, { addonId: offer.id, sizeId: size.id });
                                          const left = availability?.toppings.find((item) => item.toppingId === topping.id)?.remaining;
                                          return (
                                            <div key={topping.id} className="flex items-center justify-between gap-3 text-sm text-muted">
                                              <span>{topping.name} · {formatMoney(topping.priceCents, offer.currency)}{left != null ? ` · ${left} left` : ''}</span>
                                              <span className="flex items-center gap-2">
                                                <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeTopping(offer, topping.id, (extra?.quantity ?? 0) - 1, size.id)}>-</button>
                                                <span className="min-w-6 text-center text-ink">{extra?.quantity ?? 0}</span>
                                                <button type="button" className="rounded-lg border border-line px-3 py-1 disabled:text-muted" disabled={(extra?.quantity ?? 0) >= toppingCap} onClick={() => changeTopping(offer, topping.id, (extra?.quantity ?? 0) + 1, size.id)}>+</button>
                                              </span>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          <div className="mt-3 flex items-center gap-2">
                            {!chosen && (offer.sizes ?? []).length === 0 && (
                              <button type="button" disabled={blocked || !day || !time} onClick={() => changeAddon(offer, offer.minQty)} className="rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:text-muted">
                                Add
                              </button>
                            )}
                            {chosen && offer.pricingModel === 'PER_UNIT' && (
                              <>
                                <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeAddon(offer, chosen.quantity - 1)}>-</button>
                                <span className="min-w-6 text-center text-sm">{chosen.quantity}</span>
                                <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeAddon(offer, chosen.quantity + 1)}>+</button>
                              </>
                            )}
                            {chosen && (
                              <button type="button" className="text-sm text-muted underline" onClick={() => changeAddon(offer, 0)}>Remove</button>
                            )}
                          </div>
                          {chosen && (offer.sizes ?? []).length === 0 && (offer.toppings ?? []).length > 0 && (
                            <div className="mt-3 grid gap-2">
                              <p className="text-sm text-muted">Toppings</p>
                              {offer.toppings.map((topping) => {
                                const picked = chosen.toppings?.find((item) => item.toppingId === topping.id);
                                const toppingCap = toppingRoom(topping, picked?.quantity ?? 0);
                                const left = availability?.toppings.find((item) => item.toppingId === topping.id)?.remaining;
                                return (
                                  <div key={topping.id} className="flex items-center justify-between gap-3 text-sm">
                                    <span>{topping.name} · {formatMoney(topping.priceCents, offer.currency)}{left != null ? ` · ${left} left` : ''}</span>
                                    <span className="flex items-center gap-2">
                                      <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeTopping(offer, topping.id, (picked?.quantity ?? 0) - 1)}>-</button>
                                      <span className="min-w-6 text-center">{picked?.quantity ?? 0}</span>
                                      <button type="button" className="rounded-lg border border-line px-3 py-1 disabled:text-muted" disabled={(picked?.quantity ?? 0) >= toppingCap} onClick={() => changeTopping(offer, topping.id, (picked?.quantity ?? 0) + 1)}>+</button>
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {quoteNote && <p className="mt-3 text-sm text-warn">{quoteNote}</p>}
          </section>
        )}

        {step === 'extras' && (
        <>
        <section className="grid gap-4 rounded-3xl border border-line bg-panel p-6 md:grid-cols-2">
          <h2 className="font-display text-xl md:col-span-2">Guest of honor</h2>
          <label className="text-sm">Name *
            <input value={honorName} onChange={(event) => { setHonorName(event.target.value); setFieldErrors((current) => ({ ...current, honorName: '' })); }} aria-invalid={Boolean(fieldErrors.honorName)} className="mt-1 w-full rounded-xl border border-line bg-void px-3 py-3" />
            {fieldErrors.honorName && <span className="mt-1 block text-sm text-danger">{fieldErrors.honorName}</span>}
          </label>
          <label className="text-sm">Age *
            <select value={honorAge} onChange={(event) => { setHonorAge(event.target.value); setFieldErrors((current) => ({ ...current, honorAge: '' })); }} aria-invalid={Boolean(fieldErrors.honorAge)} className="mt-1 w-full rounded-xl border border-line bg-void px-3 py-3">
              <option value="">Choose</option>
              {Array.from({ length: 18 }, (_, age) => age + 1).map((age) => <option key={age} value={age}>{age}</option>)}
            </select>
            {fieldErrors.honorAge && <span className="mt-1 block text-sm text-danger">{fieldErrors.honorAge}</span>}
          </label>
        </section>

        <label className="block rounded-3xl border border-line bg-panel p-6 text-sm">Additional information
          <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} placeholder="Allergies, access, or other notes" className="mt-1 w-full rounded-xl border border-line bg-void px-3 py-3" />
        </label>

        {error && <p className="text-sm text-danger">{error}</p>}
        {quoteNote && addonOffers.length === 0 && <p className="text-sm text-warn">{quoteNote}</p>}
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={() => void goTo('when')} className="rounded-full border border-line px-6 py-3 text-sm font-semibold">Back</button>
          <button type="submit" className="rounded-full bg-mint px-6 py-3 font-semibold text-mint-ink">
            Continue
          </button>
        </div>
        </>
        )}
      </div>

      {step !== 'when' && <aside className="rounded-3xl border border-line bg-panel p-5 lg:sticky lg:top-6">
        <h2 className="font-display text-2xl">Your reservation</h2>
        <dl className="mt-4 space-y-4 text-sm">
          <div>
            <dt className="text-muted">Package</dt>
            <dd className="mt-1 font-semibold">{showPackage ? selected?.name : '—'}</dd>
            {detailsOpen && showPackage && selected && (
              <dd className="mt-2 space-y-1 text-muted">
                <p>{selected.durationMinutes} minutes</p>
                {inclusionNames.map((item) => <p key={item.id}>{item.name}</p>)}
              </dd>
            )}
          </div>
          <div>
            <dt className="text-muted">Date</dt>
            <dd>{day ? displayDay(day) : '—'}</dd>
          </div>
          <div>
            <dt className="text-muted">Guests</dt>
            <dd>{showPartySize ? guests : '—'}</dd>
          </div>
          {honorName && <div><dt className="text-muted">Guest of honor</dt><dd>{honorName}{honorAge ? `, age ${honorAge}` : ''}</dd></div>}
          {notes && <div><dt className="text-muted">Notes</dt><dd>{notes}</dd></div>}
          <div className="flex justify-between border-t border-line pt-3">
            <span>Package</span>
            <span>{showPartySize && selected ? formatMoney(quote?.packageCents ?? total, selected.currency) : '—'}</span>
          </div>
          {(quote?.lines ?? []).map((line) => (
            <div key={`${line.addonId}:${line.name}`} className="flex justify-between gap-3">
              <span>{line.name}{line.quantity > 1 ? ` × ${line.quantity}` : ''}</span>
              <span>{formatMoney(line.lineTotalCents, line.currency)}</span>
            </div>
          ))}
          {showPartySize && quote?.promotionName && (quote.promotionDiscountCents ?? 0) > 0 && (
            <div className="flex justify-between gap-3 text-mint">
              <span>{quote.promotionName}</span>
              <span>−{formatMoney(quote.promotionDiscountCents ?? 0, selected?.currency || 'INR')}</span>
            </div>
          )}
          {showPartySize && (quote?.couponDiscountCents ?? 0) > 0 && (
            <div className="flex justify-between gap-3 text-mint">
              <span>{quote?.couponCode}</span>
              <span>−{formatMoney(quote?.couponDiscountCents ?? 0, selected?.currency || 'INR')}</span>
            </div>
          )}
          {showPartySize && (quote?.loyaltyDiscountCents ?? 0) > 0 && (
            <div className="flex justify-between gap-3 text-mint">
              <span>Reward points</span>
              <span>−{formatMoney(quote?.loyaltyDiscountCents ?? 0, selected?.currency || 'INR')}</span>
            </div>
          )}
          {showPartySize && step === 'extras' && (
            <div className="space-y-3 border-t border-line pt-3">
              <label className="block text-sm">
                Coupon
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    value={couponDraft}
                    onChange={(event) => setCouponDraft(event.target.value.toUpperCase())}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void applyCoupon(couponDraft.trim());
                      }
                    }}
                    placeholder="Code"
                    className="min-w-0 flex-1 rounded-2xl border border-line bg-void px-3 py-2"
                    autoComplete="off"
                  />
                  <button type="button" disabled={reserving} onClick={() => void applyCoupon(couponDraft.trim())} className="rounded-full border border-line px-4 py-2 text-sm">Apply</button>
                  {couponCode && <button type="button" disabled={reserving} onClick={() => void applyCoupon('')} className="text-sm text-muted">Remove</button>}
                </div>
              </label>
              {(quote?.publicOffers ?? []).map((offer) => (
                <p key={offer.id} className="text-mint">{offer.name} · −{formatMoney(offer.discountCents, selected?.currency || 'INR')}</p>
              ))}
              {token && pointOffer && (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={usePoints}
                    disabled={reserving}
                    onChange={(event) => {
                      const next = event.target.checked;
                      setUsePoints(next);
                      void applyPoints(next ? pointOffer.points : 0);
                    }}
                  />
                  <span>Use {pointOffer.points} reward points (−{formatMoney(pointOffer.discountCents, selected?.currency || 'INR')})</span>
                </label>
              )}
              {!token && <p className="text-sm text-muted">Sign in to use reward points.</p>}
              {error && <p className="text-sm text-danger">{error}</p>}
            </div>
          )}
          {showPartySize && <TaxBreakdown snapshot={quote?.taxSnapshot} currency={selected?.currency || 'INR'} />}
          <div className="flex justify-between font-display text-xl">
            <span>Total price</span>
            <span className="text-mint">{showPartySize && selected ? formatMoney(quote?.amountCents ?? total, selected.currency) : '—'}</span>
          </div>
        </dl>
        <button type="button" className="mt-4 text-sm text-muted" onClick={() => setDetailsOpen((open) => !open)}>
          {detailsOpen ? 'Close detailed total' : 'Show detailed total'}
        </button>
      </aside>}
    </form>
  );
}

type FieldErrors = {
  honorName?: string;
  honorAge?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string;
};

export function guestOfHonorErrors(name: string, age: string): FieldErrors {
  return {
    honorName: name.trim() ? '' : 'Enter the guest of honor name.',
    honorAge: /^(?:[1-9]|1[0-8])$/.test(age) ? '' : 'Choose the guest of honor age.',
  };
}

export function contactFieldErrors(input: { firstName: string; lastName: string; phone: string; email: string }): FieldErrors {
  const email = input.email.trim();
  return {
    firstName: input.firstName.trim() ? '' : 'Enter your first name.',
    lastName: input.lastName.trim() ? '' : 'Enter your last name.',
    phone: /^[6-9]\d{9}$/.test(input.phone.trim()) ? '' : 'Enter a 10-digit mobile number.',
    email: !email ? 'Enter your email address.' : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'Enter a valid email address.',
  };
}

function contactReady(input: { firstName: string; lastName: string; phone: string; email: string }) {
  const errors = contactFieldErrors(input);
  return !errors.firstName && !errors.lastName && !errors.phone && !errors.email;
}

function ContactField({ label, value, onChange, type = 'text', required = false, error, inputMode, maxLength }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
  error?: string;
  inputMode?: 'numeric' | 'email' | 'text';
  maxLength?: number;
}) {
  return (
    <label className="grid items-center gap-3 text-sm sm:grid-cols-[140px_1fr]">
      <span className="font-semibold">{label}{required ? ' *' : ''}</span>
      <input required={required} type={type} value={value} autoComplete="off" inputMode={inputMode} maxLength={maxLength} aria-invalid={Boolean(error)} onChange={(event) => onChange(event.target.value)} className="rounded-xl border border-line bg-void px-3 py-3" />
      {error && <span className="text-sm text-danger sm:col-start-2">{error}</span>}
    </label>
  );
}

function releasePartyHold(current: PartyHold) {
  return fetch(`${gateway}/api/booking/party-holds/${current.id}/release`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: current.token }),
    keepalive: true,
  }).catch(() => undefined);
}

function formatHold(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function longDate(day: string) {
  const [year, month, date] = day.split('-').map(Number);
  const value = new Date(year ?? 0, (month ?? 1) - 1, date ?? 1);
  const dayNumber = value.getDate();
  const suffix = dayNumber % 10 === 1 && dayNumber !== 11 ? 'st'
    : dayNumber % 10 === 2 && dayNumber !== 12 ? 'nd'
      : dayNumber % 10 === 3 && dayNumber !== 13 ? 'rd'
        : 'th';
  return `${value.toLocaleString('en-US', { month: 'long' })} ${dayNumber}${suffix}`;
}

function AvailabilityLegend() {
  const items = [
    ['bg-mint', 'Available'],
    ['bg-warn', 'Partially available'],
    ['bg-line', 'Unavailable'],
  ];
  return (
    <ul className="mt-3 flex flex-wrap gap-3 text-xs text-muted">
      {items.map(([swatch, label]) => (
        <li key={label} className="flex items-center gap-2">
          <span className={`size-2.5 rounded-full ${swatch}`} />
          {label}
        </li>
      ))}
    </ul>
  );
}

function slotStatusLabel(state: AvailabilityDay['slots'][number]['state']) {
  if (state === 'TEMPORARILY_HELD') return 'Temporarily held';
  if (state === 'BOOKED') return 'Booked';
  if (state === 'UNAVAILABLE') return 'Unavailable';
  return 'Available';
}

function monthBounds(cursor: Date) {
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const last = new Date(year, month + 1, 0).getDate();
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    from: `${year}-${pad(month + 1)}-01`,
    to: `${year}-${pad(month + 1)}-${pad(last)}`,
  };
}

function MonthCalendar({ cursor, selected, days, today, onCursor, onSelect }: {
  cursor: Date;
  selected: string;
  days: AvailabilityDay[];
  today: string;
  onCursor: (date: Date) => void;
  onSelect: (day: string) => void;
}) {
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const cells = [...Array.from({ length: lead }, () => ''), ...Array.from({ length: count }, (_, index) => String(index + 1))];

  return (
    <div>
      <div className="flex items-center justify-between">
        <button type="button" className="grid size-9 place-items-center rounded-xl border border-line" onClick={() => onCursor(new Date(year, month - 1, 1))} aria-label="Previous month">‹</button>
        <p className="font-display tracking-wide">{cursor.toLocaleString('en-US', { month: 'long', year: 'numeric' })}</p>
        <button type="button" className="grid size-9 place-items-center rounded-xl border border-line" onClick={() => onCursor(new Date(year, month + 1, 1))} aria-label="Next month">›</button>
      </div>
      <div className="mt-4 grid grid-cols-7 gap-1 text-center text-[11px] uppercase tracking-wide text-muted">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label) => <span key={label}>{label}</span>)}
      </div>
      <div className="mt-2 grid grid-cols-7 gap-1 text-center text-sm">
        {cells.map((cell, index) => {
          if (!cell) return <span key={`empty-${index}`} />;
          const value = `${year}-${String(month + 1).padStart(2, '0')}-${cell.padStart(2, '0')}`;
          const state = days.find((item) => item.date === value)?.state;
          const disabled = value < today || state !== 'AVAILABLE' && state !== 'PARTIAL';
          const active = value === selected;
          const tone = state === 'AVAILABLE' ? 'text-mint' : state === 'PARTIAL' ? 'text-warn' : 'text-line';
          const label = state === 'AVAILABLE' ? 'available' : state === 'PARTIAL' ? 'partially available' : 'unavailable';
          return (
            <button key={value} type="button" disabled={disabled} aria-label={`${cell} ${label}`} onClick={() => onSelect(value)} className={`mx-auto grid size-10 place-items-center rounded-full ${active ? 'bg-violet font-semibold text-white' : disabled ? 'text-line' : `${tone} hover:bg-void`}`}>
              {cell}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function BookingStepper({ current, canReach, onPick }: { current: Step; canReach: (step: Step) => boolean; onPick: (step: Step) => void }) {
  return (
    <div className="overflow-x-auto px-1 py-3">
      <ol className="relative flex min-w-[760px] items-center justify-between">
        <span className="absolute top-1/2 right-4 left-4 z-0 h-1 -translate-y-1/2 rounded-full bg-gradient-to-r from-violet via-mint to-pink" aria-hidden />
        {bookingFlow.map((item) => {
          const active = item.id === current;
          const open = canReach(item.id);
          return (
            <li key={item.id} className="relative z-10">
              <button
                type="button"
                disabled={!open || active}
                onClick={() => onPick(item.id)}
                className={`rounded-full border-2 bg-void px-3 py-2 text-[11px] font-semibold uppercase tracking-wide ${active ? 'border-mint text-ink' : open ? 'border-transparent text-mint' : 'border-transparent text-muted'}`}
              >
                {item.label}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function StepArrows({ kicker, title, onBack, onNext, nextDisabled = false, nextType = 'button', nextLabel = 'Next' }: {
  kicker: string;
  title: string;
  onBack?: () => void;
  onNext?: () => void;
  nextDisabled?: boolean;
  nextType?: 'button' | 'submit';
  nextLabel?: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <button type="button" onClick={onBack} disabled={!onBack} aria-label="Previous step" className="grid size-11 shrink-0 place-items-center rounded-2xl bg-violet text-2xl text-white disabled:opacity-30">‹</button>
      <div className="min-w-0 flex-1 text-center">
        <p className="text-[11px] uppercase tracking-[0.22em] text-mint">{kicker}</p>
        <h1 className="font-display text-3xl">{title}</h1>
      </div>
      <button type={nextType} onClick={onNext} disabled={nextDisabled} aria-label={nextLabel} className="grid size-11 shrink-0 place-items-center rounded-2xl border border-line bg-void text-2xl disabled:opacity-30">›</button>
    </div>
  );
}

function stepTitle(step: Step) {
  if (step === 'venue') return 'Choose a location';
  if (step === 'package') return 'Select your package';
  if (step === 'guests') return 'How many guests?';
  if (step === 'when') return 'Select your date and time';
  if (step === 'extras') return 'Add extras';
  if (step === 'info') return 'Your information';
  return 'Review';
}

function periodOf(clock: string): DayPeriod {
  const hour = Number(clock.slice(0, 2));
  if (hour < 12) return 'Morning';
  if (hour < 16) return 'Midday';
  if (hour < 21) return 'Evening';
  return 'Late';
}

function periodHint(period: DayPeriod) {
  if (period === 'Morning') return 'Before 12pm';
  if (period === 'Midday') return '12pm–4pm';
  if (period === 'Evening') return '4pm–9pm';
  return 'After 9pm';
}

function venueClock(timeZone: string, instant: number) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(instant));
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '0';
  const hour = Number(read('hour')) % 24;
  const minute = Number(read('minute'));
  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    minutes: hour * 60 + minute,
  };
}

function clockMinutes(clock: string) {
  const [hour, minute] = clock.split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

function minutesClock(total: number) {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function zonedStart(day: string, clock: string, timeZone: string) {
  const [year, month, date] = day.split('-').map(Number);
  const [hour, minute] = clock.split(':').map(Number);
  const guess = Date.UTC(year ?? 0, (month ?? 1) - 1, date ?? 1, hour ?? 0, minute ?? 0);
  const offset = zoneOffset(new Date(guess), timeZone);
  return new Date(guess - offset).toISOString();
}

function zoneOffset(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'));
  return asUtc - date.getTime();
}

function groupAddons(offers: VenueAddonOffer[]) {
  const groups = new Map<string, VenueAddonOffer[]>();
  for (const offer of offers) {
    const items = groups.get(offer.categoryName) ?? [];
    items.push(offer);
    groups.set(offer.categoryName, items);
  }
  return [...groups.entries()].map(([category, items]) => ({ category, items }));
}

type AddonChoice = {
  addonId: string;
  quantity: number;
  sizeId?: string;
  toppings?: Array<{ toppingId: string; quantity: number }>;
};

function addonPriceSentence(offer: VenueAddonOffer) {
  if ((offer.sizes ?? []).length > 0) {
    return offer.sizes.map((size) => `${size.name} ${formatMoney(size.priceCents, offer.currency)}`).join(' · ');
  }
  const money = formatMoney(offer.unitPriceCents, offer.currency);
  if (offer.pricingModel === 'PER_GUEST') return `${money} per guest`;
  if (offer.pricingModel === 'PER_UNIT') return `${money} per ${offer.unitLabel || 'unit'}`;
  return `${money} per booking`;
}

function clockLabel(clock: string) {
  const minutes = clockMinutes(clock);
  const hour = Math.floor(minutes / 60);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const shown = hour % 12 || 12;
  return `${shown}:${String(minutes % 60).padStart(2, '0')}${suffix}`;
}

function displayDay(day: string) {
  const [year, month, date] = day.split('-');
  return `${month}/${date}/${year}`;
}

