import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, gateway } from '../api';
import { useAuth } from '../auth';
import { formatMoney } from '../money';
import { readTaxSnapshot, taxPercent, taxRateLabel } from '../components/TaxBreakdown';
import type { TaxSnapshot } from '@arcade/contracts';
import type { BookingBill } from './BookingDetail';

type ReceiptDocument = {
  documentNumber: string;
  kind: 'BILL' | 'CREDIT_NOTE';
  amountCents: number;
  currency: string;
  issuedAt: string;
  paymentId: string | null;
  tax?: TaxSnapshot | null;
};

type ReceiptBooking = Partial<BookingBill> & {
  id?: string;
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
  status?: string;
  venueId?: string | null;
  machineId?: string | null;
};

type PaymentRow = { id: string; provider?: string; purpose?: string };

export function ReceiptPage() {
  const { id = '', documentNumber = '' } = useParams();
  const number = decodeURIComponent(documentNumber);
  const { token } = useAuth();
  const [receipt, setReceipt] = useState<{ document: ReceiptDocument; booking: ReceiptBooking } | null>(null);
  const [method, setMethod] = useState('');
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!token || !id || !number) return;
    api<{ document: ReceiptDocument; booking: ReceiptBooking }>(
      `/api/booking/bookings/${id}/documents/${encodeURIComponent(number)}`,
      {},
      token,
    ).then(async (next) => {
      setReceipt(next);
      const rows = await api<PaymentRow[]>(`/api/payment/payments/by-booking/${id}/list`, {}, token).catch(() => [] as PaymentRow[]);
      const match = rows.find((row) => row.id === next.document.paymentId);
      if (match) setMethod(match.provider === 'RAZORPAY' ? 'Razorpay' : 'Simulated checkout');
    }).catch((reason: Error) => setError(reason.message));
  }, [token, id, number]);

  const booking = receipt?.booking;
  const document = receipt?.document;
  const credit = document?.kind === 'CREDIT_NOTE';
  const currency = booking?.currency ?? document?.currency ?? 'INR';
  const start = booking?.startAt ?? booking?.start_at;
  const duration = booking?.durationMinutes ?? booking?.duration_minutes;
  const pack = booking?.packageCode ?? booking?.package_code;
  const guests = booking?.guestCount ?? booking?.guest_count;
  const packageCents = Number(booking?.packageCents ?? booking?.package_cents ?? 0);
  const couponCents = Number(booking?.couponDiscountCents ?? booking?.coupon_discount_cents ?? 0);
  const couponCode = booking?.couponCode ?? booking?.coupon_code;
  const promotionCents = Number(booking?.promotionDiscountCents ?? booking?.promotion_discount_cents ?? 0);
  const loyaltyCents = Number(booking?.loyaltyDiscountCents ?? booking?.loyalty_discount_cents ?? 0);
  const total = Number(booking?.amountCents ?? booking?.amount_cents ?? 0);
  const taxSnapshot = document?.tax ?? readTaxSnapshot(booking?.taxSnapshot ?? booking?.tax_snapshot);
  const refundShare = document?.tax
    ? document.tax
    : credit && taxSnapshot && total > 0
      ? creditTaxShare(taxSnapshot, document?.amountCents ?? 0, total)
      : taxSnapshot;
  const bookingNumber = booking?.bookingNumber ?? booking?.booking_number ?? booking?.id;

  async function download() {
    if (!token) return;
    setDownloading(true);
    setError('');
    try {
      const response = await fetch(`${gateway}/api/booking/bookings/${id}/documents/${encodeURIComponent(number)}.pdf`, {
        headers: { authorization: `Bearer ${token}` },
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
    <div className="receipt-page">
      <div className="mb-6 flex items-center justify-between print:hidden">
        <Link to={`/account/bookings/${id}`} className="rounded-full border border-line px-4 py-2 text-sm font-semibold text-mint">Back</Link>
        <div className="flex gap-2">
          <button type="button" onClick={() => void download()} disabled={downloading} className="rounded-full border border-mint px-4 py-2 text-sm font-semibold text-mint">Download PDF</button>
          <button type="button" onClick={() => window.print()} className="rounded-full bg-mint px-4 py-2 text-sm font-semibold text-mint-ink">Print</button>
        </div>
      </div>
      {error && <p className="text-danger">{error}</p>}
      {document && booking && (
        <article className="mx-auto max-w-2xl rounded-3xl border border-line bg-white p-8 text-stone-900">
          <div className="flex items-start justify-between gap-4 border-b border-stone-200 pb-4">
            <div>
              <p className="text-xs uppercase tracking-[0.16em] text-stone-500">Arcade</p>
              <h1 className="mt-2 font-display text-3xl">{credit ? 'Credit note' : 'Receipt'}</h1>
            </div>
            <div className="text-right text-sm">
              <p className="text-lg">{document.documentNumber}</p>
              <p className="text-stone-600">Booking {bookingNumber}</p>
              <p className="text-stone-600">{new Date(document.issuedAt).toLocaleString()}</p>
            </div>
          </div>
          <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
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
            <table className="mt-6 w-full text-sm">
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
                    <td className="py-2 text-right">{formatMoney(packageCents, currency)}</td>
                  </tr>
                )}
                {booking.addons?.map((line) => (
                  <tr key={`${line.name}-${line.quantity}`} className="border-b border-stone-100">
                    <td className="py-2">{line.name}</td>
                    <td className="py-2 text-right">{line.quantity}</td>
                    <td className="py-2 text-right">{line.lineTotalCents ? formatMoney(line.lineTotalCents, currency) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <dl className="ml-auto mt-4 grid max-w-xs gap-2 text-sm">
            {promotionCents > 0 && <Row label="Promotion" value={formatMoney(-promotionCents, currency)} />}
            {couponCents > 0 && <Row label="Coupon" value={`${couponCode ?? 'Coupon'} ${formatMoney(-couponCents, currency)}`} />}
            {loyaltyCents > 0 && <Row label="Points" value={formatMoney(-loyaltyCents, currency)} />}
            {refundShare && (
              <>
                <p className="pt-2 font-semibold">Test tax breakdown</p>
                <p className="text-stone-500">This is not a GST invoice.</p>
                <Row label="Taxable amount" value={formatMoney(refundShare.taxablePaise, currency)} />
                <p className="text-stone-500">GST {taxPercent(refundShare.gstRateBps ?? taxSnapshot?.gstRateBps)} applies to this taxable amount after discounts.</p>
                {refundShare.intraState ? (
                  <>
                    <Row label={taxRateLabel('CGST', refundShare.cgstRateBps ?? taxSnapshot?.cgstRateBps)} value={formatMoney(refundShare.cgstPaise, currency)} />
                    <Row label={taxRateLabel('SGST', refundShare.sgstRateBps ?? taxSnapshot?.sgstRateBps)} value={formatMoney(refundShare.sgstPaise, currency)} />
                  </>
                ) : (
                  <Row label={taxRateLabel('IGST', refundShare.igstRateBps ?? taxSnapshot?.igstRateBps)} value={formatMoney(refundShare.igstPaise, currency)} />
                )}
              </>
            )}
            <Row label="Final amount" value={formatMoney(total, currency)} />
            <Row label={credit ? 'Amount owed' : 'This document'} value={formatMoney(document.amountCents, document.currency)} />
            {!credit && method && <Row label="Method" value={method} />}
            {credit && <Row label="Status" value="Refund pending. This amount is owed. It has not been sent back yet." />}
          </dl>
        </article>
      )}
    </div>
  );
}

function creditTaxShare(snapshot: TaxSnapshot, refundCents: number, bookingCents: number) {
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

function Row(props: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-stone-500">{props.label}</dt>
      <dd className="text-right">{props.value}</dd>
    </div>
  );
}
