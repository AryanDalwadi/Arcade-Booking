import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney } from '../money';
import { ListPager, useListPage } from '../Pager';
import { payForBooking } from '../pay';
import { BookingDetail, type BookingBill } from './BookingDetail';
import { RescheduleForm } from './RescheduleForm';

function canReschedule(row: BookingRow, staff: boolean, cutoffHours: number) {
  if (row.status !== 'CONFIRMED' || row.paymentStatus !== 'COMPLETED') return false;
  if (staff) return true;
  const start = Date.parse(row.startAt);
  return Number.isFinite(start) && start - Date.now() >= cutoffHours * 3_600_000;
}

type BookingRow = BookingBill & {
  machineId: string | null;
  venueId: string | null;
  status: string;
  paymentStatus?: string;
  addons: Array<BookingBill['addons'][number] & { addonId: string; lineKey: string }>;
};

export function AccountPage() {
  const { token, user } = useAuth();
  const [rows, setRows] = useState<BookingRow[] | null>(null);
  const [error, setError] = useState('');
  const [paying, setPaying] = useState('');
  const [moving, setMoving] = useState('');
  const [open, setOpen] = useState('');
  const [cutoffHours, setCutoffHours] = useState(24);
  const staff = Boolean(user?.roles.includes('ADMIN') || user?.roles.includes('STAFF'));

  useEffect(() => {
    api<{ rescheduleCutoffHours?: number }>('/api/catalog/booking-rules')
      .then((rules) => {
        if (typeof rules.rescheduleCutoffHours === 'number') setCutoffHours(rules.rescheduleCutoffHours);
      })
      .catch(() => undefined);
  }, []);

  function load() {
    if (!token) return;
    api<Array<Record<string, unknown>>>('/api/booking/bookings', {}, token)
      .then((data) => setRows(data.map(normalize)))
      .catch((reason: Error) => setError(reason.message));
  }

  useEffect(load, [token]);

  async function pay(id: string) {
    if (!token) return;
    setPaying(id);
    setError('');
    try {
      await payForBooking(id, token);
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Payment failed');
    } finally {
      setPaying('');
    }
  }

  const list = rows ?? [];
  const paging = useListPage(list.length, '');
  const visible = list.slice(paging.start, paging.start + paging.pageSize);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl">My bookings</h1>
        <Link to="/account/rewards" className="text-sm text-mint">Rewards</Link>
      </div>
      {error && <p className="mt-4 text-danger">{error}</p>}
      {rows && rows.length === 0 && <p className="mt-6">No bookings yet. <Link to="/book" className="text-mint">Book a machine or a party</Link>.</p>}
      <ul className="mt-6 space-y-3">
        {visible.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-line bg-panel p-5">
            <div>
              <p className="font-display text-xl">{row.packageCode ? `${row.packageCode} party` : 'Machine booking'}</p>
              <p className="text-sm text-muted">
                {new Date(row.startAt).toLocaleString()} · {row.durationMinutes} min
                {row.guestCount ? ` · ${row.guestCount} guests` : ''}
              </p>
              {row.addons.length > 0 && (
                <p className="mt-1 text-sm text-muted">{row.addons.map((line) => `${line.name} × ${line.quantity}`).join(', ')}</p>
              )}
              <p className="mt-1 text-sm">{formatMoney(row.amountCents, row.currency)} · {label(row)}</p>
            </div>
            <div className="flex flex-col items-end gap-2">
              {row.status === 'PENDING_PAYMENT' && (
                <button type="button" disabled={paying === row.id} onClick={() => pay(row.id)} className="rounded-full bg-mint px-4 py-2 font-semibold text-mint-ink">
                  {paying === row.id ? 'Paying…' : 'Pay now'}
                </button>
              )}
              {canReschedule(row, staff, cutoffHours) && token && (
                <button type="button" onClick={() => setMoving(moving === row.id ? '' : row.id)} className="rounded-full border border-line px-4 py-2 text-sm">
                  Reschedule
                </button>
              )}
              {token && (
                <button type="button" onClick={() => setOpen(open === row.id ? '' : row.id)} className="rounded-full border border-line px-4 py-2 text-sm">
                  {open === row.id ? 'Hide details' : 'Details'}
                </button>
              )}
            </div>
            {open === row.id && token && user && (
              <div className="basis-full">
                <BookingDetail booking={row} token={token} viewerId={user.id} />
              </div>
            )}
            {moving === row.id && token && (
              <div className="basis-full">
                <RescheduleForm
                  bookingId={row.id}
                  party={Boolean(row.packageCode)}
                  venueId={row.venueId}
                  startAt={row.startAt}
                  packageCode={row.packageCode}
                  guestCount={row.guestCount}
                  bookedAddons={row.addons}
                  token={token}
                  onDone={() => { setMoving(''); load(); }}
                  onClose={() => setMoving('')}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      <ListPager
        page={paging.page}
        pageSize={paging.pageSize}
        total={list.length}
        onPage={paging.setPage}
        onPageSize={paging.setPageSize}
      />
    </div>
  );
}

function label(row: BookingRow) {
  if (row.paymentStatus === 'COMPLETED' && row.status !== 'CONFIRMED' && row.status !== 'COMPLETED') return 'PAID';
  return row.status.replaceAll('_', ' ');
}

function normalize(row: Record<string, unknown>): BookingRow {
  const read = (camel: string, snake: string) => row[camel] ?? row[snake];
  return {
    id: String(row.id),
    userId: String(read('userId', 'user_id') ?? ''),
    machineId: read('machineId', 'machine_id') ? String(read('machineId', 'machine_id')) : null,
    venueId: read('venueId', 'venue_id') ? String(read('venueId', 'venue_id')) : null,
    packageCode: read('packageCode', 'package_code') ? String(read('packageCode', 'package_code')) : null,
    guestCount: read('guestCount', 'guest_count') == null ? null : Number(read('guestCount', 'guest_count')),
    startAt: new Date(String(read('startAt', 'start_at'))).toISOString(),
    durationMinutes: Number(read('durationMinutes', 'duration_minutes')),
    amountCents: Number(read('amountCents', 'amount_cents')),
    packageCents: Number(read('packageCents', 'package_cents') ?? 0),
    couponCode: read('couponCode', 'coupon_code') ? String(read('couponCode', 'coupon_code')) : null,
    couponDiscountCents: Number(read('couponDiscountCents', 'coupon_discount_cents') ?? 0),
    promotionDiscountCents: Number(read('promotionDiscountCents', 'promotion_discount_cents') ?? 0),
    loyaltyPoints: Number(read('loyaltyPoints', 'loyalty_points') ?? 0),
    loyaltyDiscountCents: Number(read('loyaltyDiscountCents', 'loyalty_discount_cents') ?? 0),
    currency: String(row.currency),
    status: String(row.status),
    paymentStatus: read('paymentStatus', 'payment_status') ? String(read('paymentStatus', 'payment_status')) : undefined,
    addons: Array.isArray(row.addons)
      ? row.addons.flatMap((line) => {
        if (!line || typeof line !== 'object') return [];
        const item = line as { addonId?: unknown; name?: unknown; quantity?: unknown; lineKey?: unknown; lineTotalCents?: unknown; toppings?: unknown };
        const toppings = Array.isArray(item.toppings)
          ? item.toppings.flatMap((topping) => {
            if (!topping || typeof topping !== 'object') return [];
            const choice = topping as { key?: unknown; quantity?: unknown };
            return [{ key: String(choice.key ?? ''), quantity: Number(choice.quantity ?? 1) }];
          })
          : [];
        return [{
          addonId: String(item.addonId ?? ''),
          name: String(item.name ?? ''),
          quantity: Number(item.quantity ?? 1),
          lineKey: String(item.lineKey ?? item.addonId ?? ''),
          lineTotalCents: Number(item.lineTotalCents ?? 0),
          toppings,
        }];
      })
      : [],
  };
}
