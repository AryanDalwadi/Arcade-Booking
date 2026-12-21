import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, gatewayUrl } from '../api';
import { readTaxSnapshot, taxPercent, taxRateLabel } from '../components/TaxBreakdown';
import type { TaxSnapshot } from '@arcade/contracts';

type ReceiptDocument = {
  documentNumber: string;
  kind: 'BILL' | 'CREDIT_NOTE';
  amountCents: number;
  currency: string;
  issuedAt: string;
  paymentId: string | null;
  tax?: TaxSnapshot | null;
};

type ReceiptBooking = {
  id: string;
  bookingNumber?: string | null;
  booking_number?: string | null;
  startAt?: string;
  start_at?: string;
  durationMinutes?: number;
  duration_minutes?: number;
  packageCode?: string | null;
  package_code?: string | null;
  guestCount?: number | null;
  guest_count?: number | null;
  amountCents?: number;
  amount_cents?: number;
  packageCents?: number;
  package_cents?: number;
  couponCode?: string | null;
  coupon_code?: string | null;
  couponDiscountCents?: number;
  coupon_discount_cents?: number;
  promotionDiscountCents?: number;
  promotion_discount_cents?: number;
  loyaltyDiscountCents?: number;
  loyalty_discount_cents?: number;
  taxSnapshot?: unknown;
  tax_snapshot?: unknown;
  currency?: string;
  addons?: Array<{ name: string; quantity: number }>;
};

type PaymentRow = { id: string; provider?: string };

export function ReceiptPage() {
  const { id = '', documentNumber = '' } = useParams();
  const number = decodeURIComponent(documentNumber);
  const [receipt, setReceipt] = useState<{ document: ReceiptDocument; booking: ReceiptBooking } | null>(null);
  const [method, setMethod] = useState('');
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let live = true;
    api<{ success: boolean; data: { document: ReceiptDocument; booking: ReceiptBooking } }>(
      `/api/booking/bookings/${id}/documents/${encodeURIComponent(number)}`,
    ).then(async (body) => {
      if (!live) return;
      setReceipt(body.data);
      const payments = await api<{ data: PaymentRow[] }>(`/api/payment/payments/by-booking/${id}/list`).catch(() => ({ data: [] as PaymentRow[] }));
      const match = payments.data.find((row) => row.id === body.data.document.paymentId);
      if (live && match) setMethod(match.provider === 'RAZORPAY' ? 'Razorpay' : 'Simulated checkout');
    }).catch((reason: Error) => {
      if (live) setError(reason.message);
    });
    return () => { live = false; };
  }, [id, number]);

  const booking = receipt?.booking;
  const document = receipt?.document;
  const credit = document?.kind === 'CREDIT_NOTE';
  const currency = booking?.currency ?? document?.currency ?? 'INR';
  const money = (cents: number) => {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100);
    } catch {
      return `${currency} ${(cents / 100).toFixed(2)}`;
    }
  };
  const start = booking?.startAt ?? booking?.start_at;
  const duration = booking?.durationMinutes ?? booking?.duration_minutes;
  const pack = booking?.packageCode ?? booking?.package_code;
  const guests = booking?.guestCount ?? booking?.guest_count;
  const packageCents = Number(booking?.packageCents ?? booking?.package_cents ?? 0);
  const couponCents = Number(booking?.couponDiscountCents ?? booking?.coupon_discount_cents ?? 0);
  const promotionCents = Number(booking?.promotionDiscountCents ?? booking?.promotion_discount_cents ?? 0);
  const loyaltyCents = Number(booking?.loyaltyDiscountCents ?? booking?.loyalty_discount_cents ?? 0);
  const total = Number(booking?.amountCents ?? booking?.amount_cents ?? 0);
  const taxSnapshot = document?.tax ?? readTaxSnapshot(booking?.taxSnapshot ?? booking?.tax_snapshot);
  const shownTax = document?.tax
    ? document.tax
    : credit && taxSnapshot && total > 0
      ? creditTaxShare(taxSnapshot, document?.amountCents ?? 0, total)
      : taxSnapshot;
  const bookingNumber = booking?.bookingNumber ?? booking?.booking_number;

  async function download() {
    setDownloading(true);
    setError('');
    try {
      const token = localStorage.getItem('arcade.auth.token');
      const response = await fetch(`${gatewayUrl}/api/booking/bookings/${id}/documents/${encodeURIComponent(number)}.pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(body?.message || 'Receipt is not available');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `${number.replaceAll('/', '-')}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Receipt is not available');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between print:hidden">
        <Link to="/admin/bookings" className="rounded-full border border-line px-4 py-2 text-sm font-semibold text-mint">Back</Link>
        <div className="flex gap-2">
          <button type="button" className="rounded-full border border-mint px-4 py-2 text-sm font-semibold text-mint" onClick={() => void download()} disabled={downloading}>Download PDF</button>
          <button type="button" className="rounded-full border border-line px-4 py-2 text-sm" onClick={() => window.print()}>Print</button>
        </div>
      </div>
      {error && <p className="text-rose-300">{error}</p>}
      {document && booking && (
        <article className="mx-auto max-w-2xl rounded-3xl border border-line bg-white p-8 text-sm text-stone-900">
          <div className="flex items-start justify-between gap-4 border-b border-stone-200 pb-4">
            <div>
              <p className="text-xs uppercase tracking-[0.16em] text-stone-500">Arcade</p>
              <h1 className="mt-2 text-2xl font-semibold">{credit ? 'Credit note' : 'Receipt'}</h1>
            </div>
            <div className="text-right">
              <p className="text-lg">{document.documentNumber}</p>
              <p className="text-stone-600">Booking {bookingNumber || booking.id}</p>
              <p className="text-stone-600">{new Date(document.issuedAt).toLocaleString()}</p>
            </div>
          </div>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            {start && (
              <div>
                <dt className="text-xs uppercase tracking-wide text-stone-500">Visit</dt>
                <dd className="mt-1">{new Date(start).toLocaleString()}{duration ? ` · ${duration} min` : ''}</dd>
              </div>
            )}
            {pack && (
              <div>
                <dt className="text-xs uppercase tracking-wide text-stone-500">Package</dt>
                <dd className="mt-1">{pack}{guests ? `, ${guests} guests` : ''}</dd>
              </div>
            )}
          </dl>
          {!credit && (
            <table className="mt-6 w-full">
              <thead>
                <tr className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
                  <th className="py-2 font-medium">Description</th>
                  <th className="py-2 text-right font-medium">Qty</th>
                  <th className="py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {packageCents > 0 && (
                  <tr className="border-b border-stone-100">
                    <td className="py-2">{pack || 'Package'}</td>
                    <td className="py-2 text-right">1</td>
                    <td className="py-2 text-right">{money(packageCents)}</td>
                  </tr>
                )}
                {booking.addons?.map((line) => (
                  <tr key={`${line.name}-${line.quantity}`} className="border-b border-stone-100">
                    <td className="py-2">{line.name}</td>
                    <td className="py-2 text-right">{line.quantity}</td>
                    <td className="py-2 text-right" />
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <dl className="ml-auto mt-4 grid max-w-xs gap-2">
            {promotionCents > 0 && <Line label="Promotion" value={money(-promotionCents)} />}
            {couponCents > 0 && <Line label="Coupon" value={money(-couponCents)} />}
            {loyaltyCents > 0 && <Line label="Points" value={money(-loyaltyCents)} />}
            {shownTax && (
              <>
                <p className="pt-2 font-semibold">Test tax breakdown</p>
                <p className="text-stone-500">This is not a GST invoice.</p>
                <Line label="Taxable amount" value={money(shownTax.taxablePaise)} />
                <p className="text-stone-500">GST {taxPercent(shownTax.gstRateBps ?? taxSnapshot?.gstRateBps)} applies to this taxable amount after discounts.</p>
                {shownTax.intraState ? (
                  <>
                    <Line label={taxRateLabel('CGST', shownTax.cgstRateBps ?? taxSnapshot?.cgstRateBps)} value={money(shownTax.cgstPaise)} />
                    <Line label={taxRateLabel('SGST', shownTax.sgstRateBps ?? taxSnapshot?.sgstRateBps)} value={money(shownTax.sgstPaise)} />
                  </>
                ) : (
                  <Line label={taxRateLabel('IGST', shownTax.igstRateBps ?? taxSnapshot?.igstRateBps)} value={money(shownTax.igstPaise)} />
                )}
              </>
            )}
            <Line label="Final amount" value={money(total)} />
            <Line label={credit ? 'Amount owed' : 'This document'} value={money(document.amountCents)} />
            {!credit && method && <Line label="Method" value={method} />}
            {credit && <Line label="Status" value="Refund pending. This amount is owed. It has not been sent back yet." />}
          </dl>
        </article>
      )}
    </div>
  );
}

function creditTaxShare(snapshot: TaxSnapshot, refundCents: number, bookingCents: number): TaxSnapshot {
  if (bookingCents <= 0) return snapshot;
  const taxPaise = Math.min(refundCents, Math.round(refundCents * snapshot.taxPaise / bookingCents));
  const cgstPaise = snapshot.intraState ? Math.round(refundCents * snapshot.cgstPaise / bookingCents) : 0;
  return {
    ...snapshot,
    taxablePaise: refundCents - taxPaise,
    cgstPaise,
    sgstPaise: snapshot.intraState ? taxPaise - cgstPaise : 0,
    igstPaise: snapshot.intraState ? 0 : taxPaise,
    taxPaise,
    payablePaise: refundCents,
  };
}

function Line(props: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-stone-500">{props.label}</dt>
      <dd className="text-right">{props.value}</dd>
    </div>
  );
}
