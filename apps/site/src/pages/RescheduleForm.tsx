import { useEffect, useState } from 'react';
import type { CheckoutOrder, PartyAvailability, VenueAddonOffer, VenuePackage } from '@arcade/contracts';
import { api } from '../api';
import { formatMoney } from '../money';
import { payCheckout } from '../pay';
import { TaxBreakdown } from '../components/TaxBreakdown';

type Preview = {
  sameSlot: boolean;
  slotFree: boolean;
  currentAmountCents: number;
  amountCents: number;
  differenceCents: number;
  refundCents: number;
  currency: string;
  couponCode: string | null;
  couponMessage: string | null;
  promotionName: string | null;
  loyaltyReleased: boolean;
  startAt: string;
  reasons?: string[];
  current?: PriceDetail;
  next?: PriceDetail;
};

type PriceDetail = {
  packageCode: string | null;
  guestCount: number | null;
  packageCents: number;
  addonCents: number;
  promotionDiscountCents: number;
  couponDiscountCents: number;
  loyaltyDiscountCents: number;
  totalCents: number;
  taxSnapshot?: import('@arcade/contracts').TaxSnapshot | null;
};

type SaveResult = {
  moved: boolean;
  paymentRequired: boolean;
  order?: CheckoutOrder;
  preview: Preview;
};

type BookedAddon = {
  addonId: string;
  quantity: number;
  lineKey: string;
  toppings: Array<{ key: string; quantity: number }>;
};

type AddonChoice = {
  addonId: string;
  quantity: number;
  sizeId?: string;
  toppings?: Array<{ toppingId: string; quantity: number }>;
};

const clocks = ['11:00', '15:00', '19:00'] as const;

export function RescheduleForm(props: {
  bookingId: string;
  party: boolean;
  venueId: string | null;
  startAt: string;
  packageCode: string | null;
  guestCount: number | null;
  bookedAddons: BookedAddon[];
  token: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const opened = localDayClock(props.startAt, 'Asia/Kolkata');
  const [day, setDay] = useState(props.party ? opened.day : '');
  const [clock, setClock] = useState<(typeof clocks)[number]>(opened.clock);
  const [machineStart, setMachineStart] = useState('');
  const [zone, setZone] = useState('Asia/Kolkata');
  const [packages, setPackages] = useState<VenuePackage[]>([]);
  const [packageCode, setPackageCode] = useState(props.packageCode ?? '');
  const [pack, setPack] = useState<VenuePackage | null>(null);
  const [slots, setSlots] = useState<PartyAvailability['days'][number]['slots']>([]);
  const [offers, setOffers] = useState<VenueAddonOffer[]>([]);
  const [guests, setGuests] = useState(props.guestCount ?? 1);
  const [chosen, setChosen] = useState<AddonChoice[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!props.party || !props.venueId) return;
    api<{ timezone?: string }>(`/api/catalog/venues/${props.venueId}`)
      .then((venue) => { if (venue.timezone) setZone(venue.timezone); })
      .catch(() => undefined);
    api<VenuePackage[]>(`/api/catalog/venues/${props.venueId}/packages`)
      .then((rows) => {
        const active = rows.filter((item) => item.active);
        setPackages(active);
        const selected = active.find((item) => item.code === props.packageCode) ?? null;
        setPack(selected);
      })
      .catch(() => setPack(null));
    api<VenueAddonOffer[]>(`/api/catalog/venues/${props.venueId}/addons`)
      .then((rows) => {
        setOffers(rows);
        setChosen(props.bookedAddons.flatMap((line) => {
          const offer = rows.find((item) => item.id === line.addonId);
          if (!offer) return [];
          const sizeId = offer.sizes.some((size) => size.id === line.lineKey) ? line.lineKey : undefined;
          const toppings = line.toppings.flatMap((topping) => {
            const match = offer.toppings.find((choice) => choice.name.trim().toLowerCase() === topping.key);
            return match ? [{ toppingId: match.id, quantity: topping.quantity }] : [];
          });
          return [{
            addonId: line.addonId,
            quantity: line.quantity,
            ...(sizeId ? { sizeId } : {}),
            ...(toppings.length > 0 ? { toppings } : {}),
          }];
        }));
      })
      .catch(() => setOffers([]));
  }, [props.party, props.venueId, props.packageCode, props.bookingId, props.bookedAddons]);

  useEffect(() => {
    if (!props.party || !props.venueId || !day || !packageCode) return;
    api<PartyAvailability>(`/api/booking/party-availability?venueId=${props.venueId}&packageCode=${encodeURIComponent(packageCode)}&from=${day}&to=${day}`)
      .then((data) => setSlots(data.days[0]?.slots ?? []))
      .catch(() => setSlots([]));
  }, [props.party, props.venueId, day, packageCode]);

  const startAt = props.party
    ? (day ? zonedStart(day, clock, zone) : '')
    : (machineStart ? new Date(machineStart).toISOString() : '');
  const minGuests = pack?.minGuests ?? 1;
  const maxGuests = pack?.maxGuests ?? Math.max(minGuests, guests);
  const guestChoices = Array.from({ length: Math.max(0, maxGuests - minGuests + 1) }, (_, index) => minGuests + index);

  function remember(nextGuests = guests, nextChosen = chosen) {
    setGuests(nextGuests);
    setChosen(nextChosen);
    setPreview(null);
  }

  async function look() {
    if (!startAt) return;
    setPending(true);
    setError('');
    try {
      setPreview(await api<Preview>(`/api/booking/bookings/${props.bookingId}/reschedule-preview`, {
        method: 'POST',
        body: JSON.stringify(props.party ? { startAt, guestCount: guests, packageCode, addons: chosen } : { startAt }),
      }, props.token));
    } catch (reason) {
      setPreview(null);
      setError(reason instanceof Error ? reason.message : 'That time could not be checked');
    } finally {
      setPending(false);
    }
  }

  async function save() {
    if (!startAt) return;
    setPending(true);
    setError('');
    try {
      const saved = await api<SaveResult>(`/api/booking/bookings/${props.bookingId}/reschedule`, {
        method: 'POST',
        body: JSON.stringify(props.party ? { startAt, guestCount: guests, packageCode, addons: chosen } : { startAt }),
      }, props.token);
      if (saved.paymentRequired && saved.order) await payCheckout(saved.order, props.token);
      props.onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The visit could not be moved');
    } finally {
      setPending(false);
    }
  }

  function pickPackage(item: VenuePackage) {
    setPackageCode(item.code);
    setPack(item);
    const nextGuests = Math.min(item.maxGuests, Math.max(item.minGuests, guests));
    remember(nextGuests);
  }

  function changeAddon(offer: VenueAddonOffer, quantity: number) {
    const previous = chosen.find((item) => item.addonId === offer.id && !item.sizeId);
    const rest = chosen.filter((item) => !(item.addonId === offer.id && !item.sizeId));
    if (quantity <= 0) {
      remember(guests, rest);
      return;
    }
    const capped = offer.pricingModel === 'PER_UNIT' ? Math.min(offer.maxQty, Math.max(offer.minQty, quantity)) : 1;
    remember(guests, [...rest, { addonId: offer.id, quantity: capped, toppings: previous?.toppings ?? [] }]);
  }

  function setSizeQuantity(offer: VenueAddonOffer, sizeId: string, quantity: number) {
    const previous = chosen.find((item) => item.addonId === offer.id && item.sizeId === sizeId);
    const rest = chosen.filter((item) => !(item.addonId === offer.id && item.sizeId === sizeId));
    if (quantity <= 0) {
      remember(guests, rest);
      return;
    }
    const max = offer.pricingModel === 'PER_UNIT' ? offer.maxQty : 20;
    remember(guests, [...rest, { addonId: offer.id, quantity: Math.min(max, quantity), sizeId, toppings: previous?.toppings ?? [] }]);
  }

  function changeTopping(offer: VenueAddonOffer, toppingId: string, quantity: number, sizeId?: string) {
    remember(guests, chosen.map((item) => {
      if (item.addonId !== offer.id || item.sizeId !== sizeId) return item;
      const topping = offer.toppings.find((choice) => choice.id === toppingId);
      const capped = Math.min(topping?.maxQty ?? 1, Math.max(0, quantity));
      const toppings = (item.toppings ?? []).filter((choice) => choice.toppingId !== toppingId);
      return { ...item, toppings: capped > 0 ? [...toppings, { toppingId, quantity: capped }] : toppings };
    }));
  }

  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      {props.party ? (
        <>
          {packages.length > 0 && (
            <div>
              <p className="text-sm text-muted">Package</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {packages.map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => pickPackage(item)}
                    className={`rounded-2xl border px-4 py-2 text-left text-sm ${item.code === packageCode ? 'border-mint bg-mint text-mint-ink' : 'border-line'}`}
                  >
                    <span className="block font-semibold">{item.name}</span>
                    <span className="block">{formatMoney(item.pricePerPersonCents, item.currency)} per guest</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div>
            <p className="text-sm text-muted">Date and time. A time another party already has stays closed. Your current time stays open so you can change the package, guests, or add-ons.</p>
            <input type="date" value={day} min={localDayClock(new Date().toISOString(), zone).day} onChange={(event) => { setDay(event.target.value); setSlots([]); setPreview(null); }} className="mt-2 rounded-2xl border border-line bg-void px-3 py-2" />
            <div className="mt-2 flex flex-wrap gap-2">
              {clocks.map((item) => {
                const current = isCurrentVisit(day, item, zone, props.startAt);
                const known = slots.find((slot) => slot.clock === item);
                const open = known ? known.state === 'AVAILABLE' || (current && new Date(props.startAt).getTime() > Date.now()) : current && new Date(props.startAt).getTime() > Date.now();
                return (
                  <button
                    key={item}
                    type="button"
                    disabled={!open}
                    onClick={() => { setClock(item); setPreview(null); }}
                    className={`rounded-2xl border px-4 py-2 text-sm ${clock === item && open ? 'border-mint bg-mint text-mint-ink' : 'border-line'} disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    <span className="block font-semibold">{clockLabel(item)}</span>
                    <span className="block text-xs">{current ? 'Current time' : slotNote(known?.state)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <p className="text-sm text-muted">Guests{pack ? `. This package is for ${pack.minGuests} to ${pack.maxGuests}.` : ''}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {guestChoices.map((count) => (
                <button key={count} type="button" onClick={() => remember(count)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${count === guests ? 'bg-mint text-mint-ink' : 'border border-line'}`}>
                  {count}
                </button>
              ))}
            </div>
          </div>
          {offers.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm text-muted">Add-ons. Add more, or remove one you no longer want.</p>
              {offers.map((offer) => {
                const plain = chosen.find((item) => item.addonId === offer.id && !item.sizeId);
                return (
                  <article key={offer.id} className="rounded-2xl border border-line p-4">
                    <p className="font-semibold">{offer.name}</p>
                    <p className="text-sm text-mint">{addonPriceSentence(offer)}</p>
                    {(offer.sizes ?? []).length > 0 && (
                      <div className="mt-3 grid gap-2">
                        {offer.sizes.map((size) => {
                          const picked = chosen.find((item) => item.addonId === offer.id && item.sizeId === size.id);
                          const quantity = picked?.quantity ?? 0;
                          return (
                            <div key={size.id}>
                              <div className="flex items-center justify-between gap-3 text-sm">
                                <span>{size.name} · {formatMoney(size.priceCents, offer.currency)}</span>
                                <span className="flex items-center gap-2">
                                  <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => setSizeQuantity(offer, size.id, quantity - 1)}>-</button>
                                  <span className="min-w-6 text-center">{quantity}</span>
                                  <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => setSizeQuantity(offer, size.id, quantity + 1)}>+</button>
                                </span>
                              </div>
                              {picked && offer.toppings.length > 0 && (
                                <div className="mt-2 grid gap-2 pl-3">
                                  {offer.toppings.map((topping) => {
                                    const extra = picked.toppings?.find((item) => item.toppingId === topping.id);
                                    return (
                                      <div key={topping.id} className="flex items-center justify-between gap-3 text-sm text-muted">
                                        <span>{topping.name} · {formatMoney(topping.priceCents, offer.currency)}</span>
                                        <span className="flex items-center gap-2">
                                          <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeTopping(offer, topping.id, (extra?.quantity ?? 0) - 1, size.id)}>-</button>
                                          <span className="min-w-6 text-center text-ink">{extra?.quantity ?? 0}</span>
                                          <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeTopping(offer, topping.id, (extra?.quantity ?? 0) + 1, size.id)}>+</button>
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
                    {(offer.sizes ?? []).length === 0 && (
                      <div className="mt-3 flex items-center gap-2">
                        {!plain && (
                          <button type="button" onClick={() => changeAddon(offer, offer.minQty)} className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Add</button>
                        )}
                        {plain && offer.pricingModel === 'PER_UNIT' && (
                          <>
                            <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeAddon(offer, plain.quantity - 1)}>-</button>
                            <span className="min-w-6 text-center text-sm">{plain.quantity}</span>
                            <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeAddon(offer, plain.quantity + 1)}>+</button>
                          </>
                        )}
                        {plain && <button type="button" className="text-sm text-muted underline" onClick={() => changeAddon(offer, 0)}>Remove</button>}
                      </div>
                    )}
                    {plain && offer.toppings.length > 0 && (
                      <div className="mt-3 grid gap-2">
                        {offer.toppings.map((topping) => {
                          const picked = plain.toppings?.find((item) => item.toppingId === topping.id);
                          return (
                            <div key={topping.id} className="flex items-center justify-between gap-3 text-sm">
                              <span>{topping.name} · {formatMoney(topping.priceCents, offer.currency)}</span>
                              <span className="flex items-center gap-2">
                                <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeTopping(offer, topping.id, (picked?.quantity ?? 0) - 1)}>-</button>
                                <span className="min-w-6 text-center">{picked?.quantity ?? 0}</span>
                                <button type="button" className="rounded-lg border border-line px-3 py-1" onClick={() => changeTopping(offer, topping.id, (picked?.quantity ?? 0) + 1)}>+</button>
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
          )}
        </>
      ) : (
        <input type="datetime-local" value={machineStart} onChange={(event) => { setMachineStart(event.target.value); setPreview(null); }} className="rounded-2xl border border-line bg-void px-3 py-2" />
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending || !startAt} onClick={() => void look()} className="rounded-full border border-line px-4 py-2 text-sm">Check price</button>
        <button type="button" disabled={pending || !preview || !preview.slotFree || preview.sameSlot} onClick={() => void save()} className="rounded-full bg-mint px-4 py-2 text-sm font-semibold text-mint-ink">
          {preview && preview.differenceCents > 0 ? 'Pay the difference' : 'Confirm new time'}
        </button>
        <button type="button" onClick={props.onClose} className="text-sm text-muted">Close</button>
      </div>
      {preview && (
        <div className="space-y-3 text-sm">
          {preview.sameSlot && <p>This is already the booked time.</p>}
          {!preview.slotFree && !preview.sameSlot && <p className="text-danger">That time is not available.</p>}
          {preview.current && preview.next && !preview.sameSlot && (
            <div className="grid gap-3 sm:grid-cols-2">
              <PriceCard title="Current price" detail={preview.current} currency={preview.currency} />
              <PriceCard title="New price" detail={preview.next} currency={preview.currency} />
            </div>
          )}
          {preview.reasons?.map((reason) => <p key={reason}>{reason}</p>)}
          {preview.differenceCents > 0 && <p>Pay {formatMoney(preview.differenceCents, preview.currency)} for the difference.</p>}
          {preview.refundCents > 0 && <p>The venue will return {formatMoney(preview.refundCents, preview.currency)}.</p>}
          {preview.promotionName && <p>Promotion {preview.promotionName} applies.</p>}
          {preview.couponCode && <p>Coupon {preview.couponCode} still applies.</p>}
          {preview.couponMessage && <p>{preview.couponMessage}</p>}
          {preview.loyaltyReleased && <p>Reward points on this booking will go back to the account.</p>}
        </div>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

function PriceCard(props: { title: string; detail: PriceDetail; currency: string }) {
  const rows = [
    ['Package', props.detail.packageCode ? `${props.detail.packageCode}${props.detail.guestCount ? `, ${props.detail.guestCount} guests` : ''}` : '—', props.detail.packageCents],
    ['Add-ons', '', props.detail.addonCents],
    ['Promotion', '', -props.detail.promotionDiscountCents],
    ['Coupon', '', -props.detail.couponDiscountCents],
    ['Reward points', '', -props.detail.loyaltyDiscountCents],
  ] as const;
  return (
    <div className="rounded-2xl border border-line p-3">
      <p className="font-semibold">{props.title}</p>
      <dl className="mt-2 space-y-1">
        {rows.filter((row) => row[2] !== 0 || row[0] === 'Package').map((row) => (
          <div key={row[0]} className="flex justify-between gap-3">
            <dt>{row[0]}{row[1] ? ` (${row[1]})` : ''}</dt>
            <dd>{formatMoney(row[2], props.currency)}</dd>
          </div>
        ))}
      </dl>
      {props.detail.taxSnapshot && (
        <div className="mt-2 space-y-1">
          <TaxBreakdown snapshot={props.detail.taxSnapshot} currency={props.currency} />
        </div>
      )}
      <p className="mt-2 flex justify-between border-t border-line pt-2 font-semibold">
        <span>Total</span>
        <span>{formatMoney(props.detail.totalCents, props.currency)}</span>
      </p>
    </div>
  );
}

function addonPriceSentence(offer: VenueAddonOffer) {
  if ((offer.sizes ?? []).length > 0) {
    return offer.sizes.map((size) => `${size.name} ${formatMoney(size.priceCents, offer.currency)}`).join(' · ');
  }
  const money = formatMoney(offer.unitPriceCents, offer.currency);
  if (offer.pricingModel === 'PER_GUEST') return `${money} per guest`;
  if (offer.pricingModel === 'PER_UNIT') return `${money} per ${offer.unitLabel || 'unit'}`;
  return `${money} per booking`;
}

function localDayClock(iso: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(iso));
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const clock = `${read('hour').padStart(2, '0')}:${read('minute').padStart(2, '0')}`;
  return {
    day: `${read('year')}-${read('month')}-${read('day')}`,
    clock: (clocks as readonly string[]).includes(clock) ? clock as (typeof clocks)[number] : '11:00',
  };
}

function isCurrentVisit(day: string, clock: string, timeZone: string, startAt: string) {
  if (!day || !startAt) return false;
  return new Date(zonedStart(day, clock, timeZone)).getTime() === new Date(startAt).getTime();
}

function slotNote(state: string | undefined) {
  if (!state) return '';
  if (state === 'AVAILABLE') return 'Open';
  if (state === 'BOOKED' || state === 'TEMPORARILY_HELD') return 'Booked';
  return 'Closed';
}

function clockLabel(clock: string) {
  if (clock === '11:00') return '11:00 AM';
  if (clock === '15:00') return '3:00 PM';
  return '7:00 PM';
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
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'));
  return asUtc - date.getTime();
}
