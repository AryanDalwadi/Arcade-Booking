import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  ApiSuccess,
  CatalogMachine,
  Inclusion,
  LoyaltyDashboard,
  PartyAvailability,
  PartyQuote,
  TaxSnapshot,
  User,
  Venue,
  VenueAddonOffer,
  VenuePackage,
} from '@arcade/contracts';
import { api } from '../api';
import { PageTitle, ResourceMessage } from '../components/ui';
import { fetchMachines } from '../features/catalogSlice';
import { useMenuAccess } from '../features/menuAccess';
import { formatInr, listInclusions, listVenueAddons, listVenuePackages, listVenues } from '../features/partiesApi';
import { confirmRazorpayCheckout, createCheckoutOrder, simulateCheckout } from '../features/paymentsSlice';
import { openRazorpayCheckout } from '../features/razorpayCheckout';
import { useAppDispatch, useAppSelector } from '../store';

type Kind = 'party' | 'machine';
type PartyStep = 'venue' | 'package' | 'guests' | 'when' | 'extras' | 'review' | 'pay';
type Customer = User & { availablePoints?: number; pendingBookings?: number };
type PartyHold = { id: string; token: string; expiresAt: string; amountCents?: number };
type MachinePrice = {
  payableCents: number;
  promotionDiscountCents: number;
  couponDiscountCents: number;
  promotionName?: string | null;
  couponCode?: string | null;
  currency: string;
  packageCents?: number;
  taxSnapshot?: TaxSnapshot | null;
};
type AddonChoice = { addonId: string; quantity: number; sizeId?: string };

const partyFlow: Array<{ id: PartyStep; label: string }> = [
  { id: 'venue', label: 'Location' },
  { id: 'package', label: 'Package' },
  { id: 'guests', label: 'Guests' },
  { id: 'when', label: 'Date & Time' },
  { id: 'extras', label: 'Extras' },
  { id: 'review', label: 'Review' },
];
const fieldClass = 'mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3 text-sm text-white';

export function WalkInBookingPage() {
  const dispatch = useAppDispatch();
  const user = useAppSelector((state) => state.auth.user);
  const machines = useAppSelector((state) => state.catalog.machines).filter((machine) => machine.status === 'ACTIVE');
  const { canAdd, status: accessStatus } = useMenuAccess('/admin/walk-in');
  const isAdmin = Boolean(user?.roles.includes('ADMIN'));

  const [kind, setKind] = useState<Kind>('machine');
  const [phone, setPhone] = useState('');
  const [matches, setMatches] = useState<User[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState('');
  const [adding, setAdding] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [inclusions, setInclusions] = useState<Inclusion[]>([]);
  const [venueId, setVenueId] = useState('');
  const [packages, setPackages] = useState<VenuePackage[]>([]);
  const [packageCode, setPackageCode] = useState('');
  const [addons, setAddons] = useState<VenueAddonOffer[]>([]);
  const [chosenAddons, setChosenAddons] = useState<AddonChoice[]>([]);
  const [availability, setAvailability] = useState<PartyAvailability['days']>([]);
  const [availabilityNote, setAvailabilityNote] = useState('');
  const [cursor, setCursor] = useState(() => new Date());
  const [day, setDay] = useState('');
  const [clock, setClock] = useState('');
  const [guests, setGuests] = useState(0);
  const [partyStep, setPartyStep] = useState<PartyStep>('venue');
  const [machineId, setMachineId] = useState('');
  const [startAt, setStartAt] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [machineBusy, setMachineBusy] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [redeemPoints, setRedeemPoints] = useState(0);
  const [partyQuote, setPartyQuote] = useState<PartyQuote | null>(null);
  const [machinePrice, setMachinePrice] = useState<MachinePrice | null>(null);
  const [bookingId, setBookingId] = useState('');
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const venue = venues.find((item) => item.id === venueId) ?? null;
  const pack = packages.find((item) => item.code === packageCode) ?? null;
  const selectedDay = availability.find((item) => item.date === day);
  const month = useMemo(() => monthBounds(cursor), [cursor]);
  const digits = phone.replace(/\D/g, '').slice(0, 10);
  const completePhone = /^[6-9]\d{9}$/.test(digits);
  const showAdd = completePhone && searched === digits && !searching && matches.length === 0 && !customer;

  const partyBody = useMemo(() => {
    if (!venue || !pack || !day || !clock || !customer || guests < 1) return null;
    return {
      venueId: venue.id,
      packageCode: pack.code,
      guestCount: guests,
      startAt: zonedStart(day, clock, venue.timezone || 'Asia/Kolkata'),
      userId: customer.id,
      ...(chosenAddons.length ? { addons: chosenAddons } : {}),
      ...(couponCode.trim() ? { couponCode: couponCode.trim() } : {}),
      ...(redeemPoints > 0 ? { redeemPoints } : {}),
    };
  }, [venue, pack, day, clock, customer, guests, chosenAddons, couponCode, redeemPoints]);

  useEffect(() => {
    void dispatch(fetchMachines());
  }, [dispatch]);

  useEffect(() => {
    void loadVenues().catch((reason: Error) => setError(reason.message));
    void listInclusions().then(setInclusions).catch(() => setInclusions([]));
  }, [isAdmin, user?.id]);

  useEffect(() => {
    if (!venueId) {
      setPackages([]);
      setAddons([]);
      return;
    }
    void Promise.all([listVenuePackages(venueId), listVenueAddons(venueId)])
      .then(([nextPackages, nextAddons]) => {
        setPackages(nextPackages.filter((item) => item.active));
        setAddons(nextAddons.filter((item) => item.active));
      })
      .catch((reason: Error) => setError(reason.message));
  }, [venueId]);

  useEffect(() => {
    if (pack) setGuests((current) => current >= pack.minGuests && current <= pack.maxGuests ? current : pack.minGuests);
  }, [pack]);

  useEffect(() => {
    if (kind !== 'party' || !venueId || !packageCode) {
      setAvailability([]);
      setAvailabilityNote('');
      return;
    }
    let cancelled = false;
    setAvailabilityNote('');
    api<ApiSuccess<PartyAvailability>>(`/api/booking/party-availability?venueId=${venueId}&packageCode=${encodeURIComponent(packageCode)}&from=${month.from}&to=${month.to}`)
      .then((body) => {
        if (!cancelled) setAvailability(body.data.days);
      })
      .catch(() => {
        if (!cancelled) {
          setAvailability([]);
          setAvailabilityNote('Availability did not load. Try another month or package.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [kind, venueId, packageCode, month.from, month.to]);

  useEffect(() => {
    if (kind !== 'machine' || !machineId || !startAt) {
      setMachineBusy(false);
      return;
    }
    const date = startAt.slice(0, 10);
    api<ApiSuccess<{ busy: Array<{ start_at: string; end_at: string }> }>>(`/api/inventory/machines/${machineId}/calendar?date=${date}`)
      .then((body) => {
        const start = new Date(startAt).getTime();
        const end = start + durationMinutes * 60_000;
        setMachineBusy(body.data.busy.some((slot) => {
          const busyStart = new Date(slot.start_at).getTime();
          const busyEnd = new Date(slot.end_at).getTime();
          return start < busyEnd && end > busyStart;
        }));
      })
      .catch(() => setMachineBusy(false));
  }, [kind, machineId, startAt, durationMinutes]);

  useEffect(() => {
    if (customer || digits.length < 3) {
      setMatches([]);
      setSearching(false);
      setSearched('');
      return;
    }
    setSearching(true);
    const handle = window.setTimeout(() => {
      api<ApiSuccess<User[]>>(`/api/identity/customers/search?q=${encodeURIComponent(digits)}`)
        .then((body) => {
          setMatches(body.data);
          setSearched(digits);
          if (completePhone && body.data.length === 1 && body.data[0]?.phone === digits) {
            void selectCustomer(body.data[0]);
          }
        })
        .catch((reason: Error) => setError(reason.message))
        .finally(() => setSearching(false));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [digits, completePhone, customer]);

  useEffect(() => {
    if (kind !== 'machine' || !customer || !machineId || !startAt || machineBusy) {
      setMachinePrice(null);
      return;
    }
    let cancelled = false;
    api<ApiSuccess<MachinePrice>>('/api/booking/coupon-preview', {
      method: 'POST',
      body: JSON.stringify({
        machineId,
        durationMinutes,
        startAt: new Date(startAt).toISOString(),
        userId: customer.id,
        ...(couponCode.trim() ? { couponCode: couponCode.trim() } : {}),
      }),
    }).then((body) => {
      if (!cancelled) {
        setMachinePrice(body.data);
        setError('');
      }
    }).catch((reason: Error) => {
      if (!cancelled) {
        setMachinePrice(null);
        if (couponCode.trim()) setError(reason.message);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [kind, customer, machineId, startAt, durationMinutes, couponCode, machineBusy]);

  useEffect(() => {
    if (kind !== 'party' || !partyBody || (partyStep !== 'extras' && partyStep !== 'review')) return;
    void quoteParty().catch((reason: Error) => setError(reason.message));
  }, [kind, partyBody, partyStep]);

  async function loadVenues() {
    const all = (await listVenues()).filter((item) => item.active);
    if (isAdmin) {
      setVenues(all);
      return;
    }
    try {
      const me = await api<ApiSuccess<{ venues: Array<{ venue_id: string }> }>>('/api/staff/me');
      const allowed = new Set(me.data.venues.map((item) => item.venue_id));
      setVenues(all.filter((item) => allowed.has(item.id)));
    } catch {
      setVenues(all);
    }
  }

  async function selectCustomer(profile: User) {
    setError('');
    setAdding(false);
    const [loyalty, bookings] = await Promise.all([
      api<ApiSuccess<{ dashboard: LoyaltyDashboard }>>(`/api/loyalty/customers/${profile.id}`).catch(() => null),
      api<ApiSuccess<Array<{ status: string }>>>(`/api/booking/bookings?userId=${profile.id}`).catch(() => null),
    ]);
    setCustomer({
      ...profile,
      availablePoints: loyalty?.data.dashboard.availablePoints ?? 0,
      pendingBookings: bookings?.data.filter((item) => item.status === 'PENDING_PAYMENT').length ?? 0,
    });
    setPhone(profile.phone ?? digits);
    setMatches([]);
  }

  async function createGuest() {
    setError('');
    setBusy(true);
    try {
      const created = await api<ApiSuccess<User>>('/api/identity/customers/guest', {
        method: 'POST',
        body: JSON.stringify({ phone: digits, displayName: guestName.trim() }),
      });
      await selectCustomer(created.data);
      setGuestName('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Guest could not be created');
    } finally {
      setBusy(false);
    }
  }

  async function quoteParty() {
    if (!partyBody) throw new Error('Choose the venue, package, date, and time.');
    const quoted = await api<ApiSuccess<PartyQuote>>('/api/booking/party-quote', {
      method: 'POST',
      body: JSON.stringify(partyBody),
    });
    setPartyQuote(quoted.data);
  }

  async function createPending() {
    if (!customer) return;
    setError('');
    setBusy(true);
    try {
      if (kind === 'party') {
        if (!partyBody) throw new Error('Choose the party details again.');
        const createdHold = await api<ApiSuccess<PartyHold>>('/api/booking/party-holds', {
          method: 'POST',
          body: JSON.stringify(partyBody),
        });
        const claimed = await api<ApiSuccess<{ id: string }>>(`/api/booking/party-holds/${createdHold.data.id}/staff-claim`, {
          method: 'POST',
          body: JSON.stringify({ token: createdHold.data.token, userId: customer.id }),
        });
        setBookingId(claimed.data.id);
        setPartyStep('pay');
      } else {
        if (!machineId || !startAt) throw new Error('Choose a machine and start time.');
        if (machineBusy) throw new Error('This machine is already booked for that time.');
        const created = await api<ApiSuccess<{ id: string }>>('/api/booking/bookings', {
          method: 'POST',
          body: JSON.stringify({
            machineId,
            startAt: new Date(startAt).toISOString(),
            durationMinutes,
            userId: customer.id,
            ...(couponCode.trim() ? { couponCode: couponCode.trim() } : {}),
          }),
        });
        setBookingId(created.data.id);
      }
      setNotice('Booking is pending payment. Take payment on this screen.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Booking could not be created');
    } finally {
      setBusy(false);
    }
  }

  async function payNow() {
    if (!bookingId) return;
    setError('');
    setBusy(true);
    try {
      const order = await dispatch(createCheckoutOrder(bookingId)).unwrap();
      if (order.alreadyPaid) {
        setPaid(true);
        setNotice('Payment already completed.');
        return;
      }
      if (order.provider === 'SIMULATED') {
        await dispatch(simulateCheckout({ bookingId, outcome: 'SUCCEED' })).unwrap();
      } else {
        const paidCheckout = await openRazorpayCheckout({
          keyId: order.keyId,
          amountCents: order.amountCents,
          currency: order.currency,
          orderId: order.orderId,
        });
        await dispatch(confirmRazorpayCheckout({
          bookingId,
          orderId: paidCheckout.razorpay_order_id,
          paymentId: paidCheckout.razorpay_payment_id,
          signature: paidCheckout.razorpay_signature,
        })).unwrap();
      }
      setPaid(true);
      setNotice('Payment received. The booking is confirmed.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Payment failed. You can retry Pay now.');
    } finally {
      setBusy(false);
    }
  }

  function resetCustomer() {
    setCustomer(null);
    setPhone('');
    setMatches([]);
    setSearched('');
    setAdding(false);
    setGuestName('');
    setBookingId('');
    setPaid(false);
    setPartyQuote(null);
    setMachinePrice(null);
    setCouponCode('');
    setRedeemPoints(0);
    setPartyStep('venue');
    setError('');
    setNotice('');
  }

  function changeAddon(offer: VenueAddonOffer, quantity: number, sizeId?: string) {
    setChosenAddons((current) => {
      const next = current.filter((item) => !(item.addonId === offer.id && item.sizeId === sizeId));
      if (quantity > 0) next.push({ addonId: offer.id, quantity, ...(sizeId ? { sizeId } : {}) });
      return next;
    });
  }

  function canReach(step: PartyStep) {
    if (step === 'venue') return true;
    if (step === 'package') return Boolean(venueId);
    if (step === 'guests') return Boolean(venueId && packageCode);
    if (step === 'when') return Boolean(venueId && packageCode && guests > 0);
    if (step === 'extras' || step === 'review') return Boolean(venueId && packageCode && guests > 0 && day && clock);
    return Boolean(bookingId);
  }

  if (accessStatus === 'idle' || accessStatus === 'loading') {
    return (
      <>
        <PageTitle eyebrow="OPERATIONS" title="Walk-in Booking" />
        <ResourceMessage kind="loading">Loading walk-in booking…</ResourceMessage>
      </>
    );
  }

  if (!canAdd) {
    return (
      <>
        <PageTitle eyebrow="OPERATIONS" title="Walk-in Booking" />
        <ResourceMessage kind="error">You need Walk-in Booking add rights to create a walk-in booking.</ResourceMessage>
      </>
    );
  }

  const machineReady = Boolean(customer?.active && machineId && startAt && machinePrice && !machineBusy);
  const paying = Boolean(bookingId) && (kind === 'machine' || partyStep === 'pay');

  return (
    <>
      <PageTitle eyebrow="OPERATIONS" title="Walk-in Booking" />
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {notice && <ResourceMessage kind="success">{notice}</ResourceMessage>}

      <div className="mb-5 flex gap-2">
        <button type="button" className={tabClass(kind === 'machine')} onClick={() => { setKind('machine'); setBookingId(''); setPaid(false); }}>Machine</button>
        <button type="button" className={tabClass(kind === 'party')} onClick={() => { setKind('party'); setBookingId(''); setPaid(false); setPartyStep(customer ? partyStep === 'pay' ? 'venue' : partyStep : 'venue'); }}>Party</button>
      </div>

      <section className="mb-6 rounded-3xl border border-line bg-panel p-5">
        <h2 className="font-display text-2xl">Customer</h2>
        <p className="mt-1 text-sm text-muted">Type the mobile number. Matching customers appear as you type.</p>
        <label className="mt-4 block text-sm">Mobile number
          <input
            className={fieldClass}
            value={digits}
            onChange={(event) => {
              setCustomer(null);
              setAdding(false);
              setPhone(event.target.value.replace(/\D/g, '').slice(0, 10));
            }}
            inputMode="numeric"
            maxLength={10}
            placeholder="10-digit mobile"
          />
        </label>
        {searching && <p className="mt-3 text-sm text-muted">Looking up customers…</p>}
        {!customer && matches.length > 0 && (
          <ul className="mt-3 grid gap-2">
            {matches.map((match) => (
              <li key={match.id}>
                <button type="button" className="flex w-full items-center justify-between rounded-2xl border border-line px-4 py-3 text-left hover:border-mint" onClick={() => void selectCustomer(match)}>
                  <span>
                    <span className="block font-semibold">{match.displayName}</span>
                    <span className="text-sm text-muted">{match.phone} · {match.accountStatus ?? 'REGISTERED'}</span>
                  </span>
                  <span className="text-sm text-mint">Select</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {showAdd && !adding && (
          <button type="button" className="mt-4 rounded-full bg-mint px-5 py-2.5 text-sm font-semibold text-mint-ink" onClick={() => setAdding(true)}>Add</button>
        )}
        {adding && (
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
            <label className="block text-sm">Guest name
              <input className={fieldClass} value={guestName} onChange={(event) => setGuestName(event.target.value)} />
            </label>
            <button type="button" className="self-end rounded-full bg-mint px-5 py-3 text-sm font-semibold text-mint-ink disabled:opacity-50" disabled={busy || !guestName.trim()} onClick={() => void createGuest()}>
              Save customer
            </button>
          </div>
        )}
        {customer && (
          <div className="mt-4 rounded-2xl border border-mint/40 bg-void p-4 text-sm">
            <p className="m-0 font-semibold text-white">{customer.displayName}</p>
            <p className="m-0 mt-1 text-muted">{customer.phone} · {customer.accountStatus ?? 'REGISTERED'} · {customer.mobileVerified ? 'Mobile verified' : 'Mobile not verified'}</p>
            <p className="m-0 mt-1 text-muted">{customer.availablePoints ?? 0} reward points · {customer.pendingBookings ?? 0} pending payment</p>
            {!customer.active && <p className="m-0 mt-2 text-danger">This customer is inactive and cannot be booked.</p>}
            <button type="button" className="mt-3 text-sm text-muted underline" onClick={resetCustomer}>Change customer</button>
          </div>
        )}
      </section>

      {customer?.active && kind === 'machine' && !paying && (
        <div className="grid gap-8 md:grid-cols-[1.2fr_0.8fr]">
          <div>
            <h1 className="font-display text-4xl">Book</h1>
            <div className="mt-6 space-y-4">
              <label className="block text-sm">Machine
                <select className={fieldClass} value={machineId} onChange={(event) => setMachineId(event.target.value)}>
                  <option value="">Choose</option>
                  {machines.map((machine: CatalogMachine) => <option key={machine.id} value={machine.id}>{machine.name}</option>)}
                </select>
              </label>
              <label className="block text-sm">Start
                <input className={fieldClass} type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} />
              </label>
              <label className="block text-sm">Duration
                <select className={fieldClass} value={String(durationMinutes)} onChange={(event) => setDurationMinutes(Number(event.target.value))}>
                  {[['30', '30 min'], ['60', '60 min'], ['90', '90 min'], ['120', '120 min']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="block text-sm">Coupon
                <input className={fieldClass} value={couponCode} onChange={(event) => setCouponCode(event.target.value.toUpperCase())} placeholder="Code" autoComplete="off" />
              </label>
              {machineBusy && <p className="text-sm text-danger">This machine is already booked for that time.</p>}
            </div>
          </div>
          <aside className="h-fit space-y-4 rounded-3xl border border-line bg-panel p-5">
            <h2 className="font-display text-2xl">Lane total</h2>
            <p className="font-display text-4xl text-mint">{machinePrice ? formatMoney(machinePrice.payableCents, machinePrice.currency) : '—'}</p>
            {machinePrice && <p className="text-sm">Machine {formatMoney(machinePrice.packageCents ?? machinePrice.payableCents, machinePrice.currency)}</p>}
            {machinePrice && machinePrice.promotionDiscountCents > 0 && <p className="text-sm text-mint">Promotion −{formatMoney(machinePrice.promotionDiscountCents, machinePrice.currency)}</p>}
            {machinePrice && machinePrice.couponDiscountCents > 0 && <p className="text-sm text-mint">{machinePrice.couponCode} −{formatMoney(machinePrice.couponDiscountCents, machinePrice.currency)}</p>}
            {machinePrice?.taxSnapshot && <TaxLines snapshot={machinePrice.taxSnapshot} currency={machinePrice.currency} />}
            <button type="button" disabled={!machineReady || busy} onClick={() => void createPending()} className="w-full rounded-full bg-mint py-3 font-semibold text-mint-ink disabled:opacity-50">
              {busy ? 'Booking…' : 'Book and pay'}
            </button>
          </aside>
        </div>
      )}

      {customer?.active && kind === 'party' && partyStep !== 'pay' && (
        <div className={`items-start gap-6 ${partyStep === 'when' ? '' : 'grid lg:grid-cols-[1.4fr_0.8fr]'}`}>
          <div className="space-y-6">
            <PartyStepper current={partyStep} canReach={canReach} onPick={setPartyStep} />
            <div className="text-center">
              <p className="text-[11px] uppercase tracking-[0.22em] text-mint">{venue?.name ?? pack?.name ?? 'Party booking'}</p>
              <h1 className="font-display text-3xl">{partyTitle(partyStep)}</h1>
            </div>

            {partyStep === 'venue' && (
              <section className="rounded-3xl border border-line bg-panel p-6">
                <label className="grid gap-2 text-sm">
                  <span className="font-semibold">Book a party at</span>
                  <select className={fieldClass} value={venueId} onChange={(event) => { setVenueId(event.target.value); setPackageCode(''); setDay(''); setClock(''); setChosenAddons([]); }}>
                    <option value="">Please select</option>
                    {venues.map((item) => <option key={item.id} value={item.id}>{[item.name, item.city].filter(Boolean).join(' · ')}</option>)}
                  </select>
                </label>
              </section>
            )}

            {partyStep === 'package' && (
              <section className="rounded-3xl border border-line bg-panel p-6">
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {packages.map((item) => {
                    const active = item.code === packageCode;
                    return (
                      <button key={item.code} type="button" onClick={() => setPackageCode(item.code)} className={`rounded-2xl border p-4 text-left ${active ? 'border-mint bg-void' : 'border-line'}`}>
                        <p className="font-display text-xl text-mint">{item.name}</p>
                        <p className="mt-2 font-display text-3xl">{formatMoney(item.pricePerPersonCents, item.currency)}</p>
                        <p className="text-xs text-muted">per guest · {item.durationMinutes} min</p>
                        <ul className="mt-3 space-y-1 text-sm text-muted">
                          {inclusions.filter((inclusion) => item.inclusionIds.includes(inclusion.id)).map((inclusion) => <li key={inclusion.id}>{inclusion.name}</li>)}
                        </ul>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {partyStep === 'guests' && pack && (
              <section className="rounded-3xl border border-line bg-panel p-6">
                <p className="text-sm text-muted">Include everyone attending. This package is for {pack.minGuests} to {pack.maxGuests} guests.</p>
                <div className="mt-4 grid grid-cols-5 gap-2 sm:grid-cols-10">
                  {Array.from({ length: pack.maxGuests - pack.minGuests + 1 }, (_, index) => pack.minGuests + index).map((count) => (
                    <button key={count} type="button" onClick={() => setGuests(count)} className={`rounded-lg py-2 text-sm font-semibold ${count === guests ? 'bg-mint text-mint-ink' : 'border border-line'}`}>
                      {count}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {partyStep === 'when' && (
              <section>
                {availabilityNote && <p className="text-sm text-warn">{availabilityNote}</p>}
                <div className="grid items-start gap-4 lg:grid-cols-2">
                  <div className="rounded-3xl border border-line bg-panel p-4">
                    <MonthCalendar cursor={cursor} selected={day} today={isoDate(new Date())} days={availability} onCursor={setCursor} onSelect={(value) => { setDay(value); setClock(''); }} />
                  </div>
                  <div className="rounded-3xl border border-line bg-panel p-4">
                    {!day && <p className="mt-6 text-center text-sm text-muted">Choose a date to see start times.</p>}
                    {day && !selectedDay && <p className="mt-6 text-center text-sm text-muted">Loading start times…</p>}
                    {day && selectedDay && (
                      <div className="mt-4 grid gap-2">
                        {selectedDay.slots.map((slot) => {
                          const open = slot.state === 'AVAILABLE';
                          const picked = clock === slot.clock;
                          return (
                            <button key={slot.clock} type="button" disabled={!open} onClick={() => setClock(slot.clock)} className={`rounded-2xl border px-4 py-3 text-left ${picked ? 'border-white bg-white text-void' : 'border-line'} ${open ? '' : 'text-muted'}`}>
                              <span className="block font-display text-lg">{clockLabel(slot.clock)}</span>
                              <span className={`mt-1 block text-xs ${picked ? 'text-void/70' : 'text-muted'}`}>{slot.state}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}

            {partyStep === 'extras' && (
              <section className="space-y-4">
                {addons.length === 0 && <p className="text-sm text-muted">No extras for this venue. Continue to review.</p>}
                {addons.map((offer) => (
                  <article key={offer.id} className="rounded-2xl border border-line p-4">
                    <p className="font-semibold">{offer.name}</p>
                    <p className="text-sm text-mint">{formatMoney(offer.unitPriceCents, offer.currency)}</p>
                    {(offer.sizes ?? []).length > 0 ? offer.sizes.map((size) => {
                      const quantity = chosenAddons.find((item) => item.addonId === offer.id && item.sizeId === size.id)?.quantity ?? 0;
                      return (
                        <div key={size.id} className="mt-3 flex items-center justify-between gap-3 text-sm">
                          <span>{size.name} · {formatMoney(size.priceCents, offer.currency)}</span>
                          <QtyButtons value={quantity} onChange={(next) => changeAddon(offer, next, size.id)} max={offer.maxQty} />
                        </div>
                      );
                    }) : (
                      <div className="mt-3">
                        <QtyButtons
                          value={chosenAddons.find((item) => item.addonId === offer.id && !item.sizeId)?.quantity ?? 0}
                          onChange={(next) => changeAddon(offer, next)}
                          max={offer.maxQty}
                        />
                      </div>
                    )}
                  </article>
                ))}
                {customer.availablePoints ? (
                  <label className="block text-sm">Reward points
                    <input className={fieldClass} type="number" min={0} max={customer.availablePoints} value={redeemPoints} onChange={(event) => setRedeemPoints(event.target.valueAsNumber || 0)} />
                  </label>
                ) : null}
                <label className="block text-sm">Coupon
                  <input className={fieldClass} value={couponCode} onChange={(event) => setCouponCode(event.target.value.toUpperCase())} placeholder="Code" />
                </label>
              </section>
            )}

            {partyStep === 'review' && partyQuote && (
              <section className="rounded-3xl border border-line bg-panel p-6">
                <PriceLines
                  currency={partyQuote.currency}
                  subtotal={partyQuote.subtotalCents ?? partyQuote.packageCents}
                  promotion={partyQuote.promotionDiscountCents ?? 0}
                  coupon={partyQuote.couponDiscountCents ?? 0}
                  loyalty={partyQuote.loyaltyDiscountCents}
                  payable={partyQuote.amountCents}
                  taxSnapshot={partyQuote.taxSnapshot}
                />
              </section>
            )}

            <div className="flex items-center justify-between gap-3">
              <button type="button" disabled={partyStep === 'venue'} className="rounded-full border border-line px-6 py-3 text-sm font-semibold disabled:opacity-40" onClick={() => setPartyStep(previousPartyStep(partyStep))}>Back</button>
              {partyStep !== 'review' ? (
                <button type="button" disabled={!canReach(nextPartyStep(partyStep))} onClick={() => setPartyStep(nextPartyStep(partyStep))} className="rounded-full bg-violet px-6 py-3 text-sm font-semibold text-white disabled:opacity-40">Next</button>
              ) : (
                <button type="button" disabled={busy || !partyQuote} onClick={() => void createPending()} className="rounded-full bg-mint px-6 py-3 font-semibold text-mint-ink disabled:opacity-50">
                  {busy ? 'Booking…' : 'Book and pay'}
                </button>
              )}
            </div>
          </div>

          {partyStep !== 'when' && (
            <aside className="rounded-3xl border border-line bg-panel p-5 lg:sticky lg:top-6">
              <h2 className="font-display text-2xl">Your reservation</h2>
              <dl className="mt-4 space-y-3 text-sm">
                <div><dt className="text-muted">Customer</dt><dd>{customer.displayName}</dd></div>
                <div><dt className="text-muted">Package</dt><dd>{pack?.name ?? '—'}</dd></div>
                <div><dt className="text-muted">Date</dt><dd>{day || '—'}</dd></div>
                <div><dt className="text-muted">Guests</dt><dd>{guests || '—'}</dd></div>
                <div className="flex justify-between border-t border-line pt-3 font-semibold">
                  <span>Total</span>
                  <span>{partyQuote ? formatMoney(partyQuote.amountCents, partyQuote.currency) : '—'}</span>
                </div>
              </dl>
            </aside>
          )}
        </div>
      )}

      {paying && (
        <section className="rounded-3xl border border-line bg-panel p-6">
          <h2 className="font-display text-2xl">Payment</h2>
          <p className="mt-2 text-sm text-muted">Booking {bookingId} is waiting for payment.</p>
          {paid ? (
            <p className="mt-4 text-mint">Payment completed.</p>
          ) : (
            <button type="button" className="mt-4 rounded-full bg-mint px-6 py-3 font-semibold text-mint-ink disabled:opacity-50" disabled={busy} onClick={() => void payNow()}>
              {busy ? 'Starting checkout…' : 'Pay now'}
            </button>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            <Link to="/admin/bookings" className="rounded-full border border-line px-5 py-2 text-sm">Open bookings</Link>
            <button type="button" className="rounded-full border border-line px-5 py-2 text-sm" onClick={resetCustomer}>New walk-in</button>
          </div>
        </section>
      )}
    </>
  );
}

function tabClass(active: boolean) {
  return `rounded-full px-4 py-2 text-sm ${active ? 'bg-mint text-mint-ink' : 'border border-line'}`;
}

function PartyStepper({ current, canReach, onPick }: { current: PartyStep; canReach: (step: PartyStep) => boolean; onPick: (step: PartyStep) => void }) {
  return (
    <div className="overflow-x-auto px-1 py-3">
      <ol className="relative flex min-w-0 items-center justify-between gap-1">
        <span className="absolute top-1/2 right-4 left-4 z-0 h-1 -translate-y-1/2 rounded-full bg-gradient-to-r from-violet via-mint to-pink" aria-hidden />
        {partyFlow.map((item) => {
          const active = item.id === current;
          const open = canReach(item.id);
          return (
            <li key={item.id} className="relative z-10 min-w-0">
              <button type="button" disabled={!open || active} onClick={() => onPick(item.id)} className={`rounded-full border-2 bg-void px-2 py-2 text-[10px] font-semibold uppercase tracking-wide sm:px-3 sm:text-[11px] ${active ? 'border-mint text-ink' : open ? 'border-transparent text-mint' : 'border-transparent text-muted'}`}>
                {item.label}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function MonthCalendar({ cursor, selected, days, today, onCursor, onSelect }: {
  cursor: Date;
  selected: string;
  days: PartyAvailability['days'];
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
          const disabled = value < today || (state !== 'AVAILABLE' && state !== 'PARTIAL');
          const active = value === selected;
          const tone = state === 'AVAILABLE' ? 'text-mint' : state === 'PARTIAL' ? 'text-warn' : 'text-line';
          return (
            <button key={value} type="button" disabled={disabled} onClick={() => onSelect(value)} className={`mx-auto grid size-10 place-items-center rounded-full ${active ? 'bg-violet font-semibold text-white' : disabled ? 'text-line' : `${tone} hover:bg-void`}`}>
              {cell}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function QtyButtons({ value, max, onChange }: { value: number; max: number; onChange: (value: number) => void }) {
  return (
    <span className="flex items-center gap-2">
      <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => onChange(Math.max(0, value - 1))}>-</button>
      <span className="min-w-6 text-center">{value}</span>
      <button type="button" className="rounded-lg border border-line px-3 py-1 disabled:text-muted" disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </span>
  );
}

function PriceLines({ currency, subtotal, promotion, coupon, loyalty, payable, taxSnapshot }: {
  currency: string;
  subtotal: number;
  promotion: number;
  coupon: number;
  loyalty: number;
  payable: number;
  taxSnapshot?: TaxSnapshot | null;
}) {
  return (
    <dl className="grid gap-2 text-sm">
      <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatMoney(subtotal, currency)}</dd></div>
      <div className="flex justify-between"><dt>Promotion</dt><dd>-{formatMoney(promotion, currency)}</dd></div>
      <div className="flex justify-between"><dt>Coupon</dt><dd>-{formatMoney(coupon, currency)}</dd></div>
      {loyalty > 0 && <div className="flex justify-between"><dt>Rewards</dt><dd>-{formatMoney(loyalty, currency)}</dd></div>}
      {taxSnapshot && <TaxLines snapshot={taxSnapshot} currency={currency} />}
      <div className="flex justify-between font-semibold text-white"><dt>Payable</dt><dd>{formatMoney(payable, currency)}</dd></div>
    </dl>
  );
}

function TaxLines({ snapshot, currency }: { snapshot: TaxSnapshot; currency: string }) {
  const percent = (bps: number) => `${bps / 100}%`;
  return (
    <>
      <div className="flex justify-between text-sm"><span>Taxable amount</span><span>{formatMoney(snapshot.taxablePaise, currency)}</span></div>
      {snapshot.intraState ? (
        <>
          <div className="flex justify-between text-sm text-muted"><span>CGST {percent(snapshot.cgstRateBps)}</span><span>{formatMoney(snapshot.cgstPaise, currency)}</span></div>
          <div className="flex justify-between text-sm text-muted"><span>SGST {percent(snapshot.sgstRateBps)}</span><span>{formatMoney(snapshot.sgstPaise, currency)}</span></div>
        </>
      ) : (
        <div className="flex justify-between text-sm text-muted"><span>IGST {percent(snapshot.igstRateBps)}</span><span>{formatMoney(snapshot.igstPaise, currency)}</span></div>
      )}
    </>
  );
}

function partyTitle(step: PartyStep) {
  if (step === 'venue') return 'Choose a location';
  if (step === 'package') return 'Select your package';
  if (step === 'guests') return 'How many guests?';
  if (step === 'when') return 'Select your date and time';
  if (step === 'extras') return 'Add extras';
  return 'Review';
}

function nextPartyStep(step: PartyStep): PartyStep {
  if (step === 'venue') return 'package';
  if (step === 'package') return 'guests';
  if (step === 'guests') return 'when';
  if (step === 'when') return 'extras';
  if (step === 'extras') return 'review';
  return 'pay';
}

function previousPartyStep(step: PartyStep): PartyStep {
  if (step === 'package') return 'venue';
  if (step === 'guests') return 'package';
  if (step === 'when') return 'guests';
  if (step === 'extras') return 'when';
  if (step === 'review') return 'extras';
  return 'venue';
}

function formatMoney(amountCents: number, currency: string) {
  if (currency === 'INR') return formatInr(amountCents);
  return `${currency} ${(amountCents / 100).toFixed(2)}`;
}

function isoDate(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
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

function clockLabel(clock: string) {
  const [hourText, minute] = clock.split(':');
  const hour = Number(hourText);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 || 12}:${minute}${suffix}`;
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
