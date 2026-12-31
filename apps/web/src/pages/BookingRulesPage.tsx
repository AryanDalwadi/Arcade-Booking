import { useEffect, useState } from 'react';
import type { BookingRules } from '@arcade/contracts';
import { FormError, errorMessage, onSubmit } from '../components/PackageFields';
import {
  PageTitle,
  ResourceMessage,
  fieldClass,
  inputClass,
  toolbarPrimaryButtonClass,
} from '../components/ui';
import { getBookingRules, saveBookingRules } from '../features/partiesApi';
import { useMenuAccess } from '../features/menuAccess';

const empty: BookingRules = {
  holdMinutes: 10,
  paymentGraceMinutes: 10,
  minGuests: 10,
  slotMinutes: 60,
  refundPolicy: '',
  rescheduleCutoffHours: 24,
  cancellationCutoffHours: 24,
  cancellationMode: 'AUTO',
  cancellationFeePercent: 0,
};

export function BookingRulesPage() {
  const { canEdit } = useMenuAccess('/admin/booking-rules');
  const [rules, setRules] = useState<BookingRules>(empty);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getBookingRules()
      .then((loaded) => {
        if (cancelled) return;
        setRules({ ...empty, ...loaded });
        setStatus('ready');
      })
      .catch((loadError) => {
        if (cancelled) return;
        setError(errorMessage(loadError, 'Booking rules could not be loaded'));
        setStatus('failed');
      });
    return () => { cancelled = true; };
  }, []);

  async function save() {
    if (!canEdit) return;
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      setRules(await saveBookingRules({
        ...rules,
        refundPolicy: rules.refundPolicy.trim(),
      }));
      setSaved(true);
    } catch (saveError) {
      setError(errorMessage(saveError, 'Booking rules could not be saved'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageTitle eyebrow="CELEBRATIONS" title="Booking rules" />
      <p className="mb-3 max-w-5xl text-sm leading-5 text-muted">
        These rules drive the customer checkout. The hold is the countdown shown after the guest reviews the party. The refund text is what the customer reads beside Process payment. The cancellation window, mode, and fee are what the server uses.
      </p>
      {status === 'loading' && <ResourceMessage kind="loading">Loading booking rules…</ResourceMessage>}
      {status === 'failed' && !rules.refundPolicy && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {status === 'ready' && (
        <form className="grid gap-3 rounded-lg border border-line bg-panel p-4" onSubmit={onSubmit(save)}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className={fieldClass}>
              Hold (minutes) *
              <input className={inputClass} type="number" min={1} max={120} value={rules.holdMinutes} onChange={(event) => setRules({ ...rules, holdMinutes: event.target.valueAsNumber })} required />
            </label>
            <label className={fieldClass}>
              Payment grace (minutes) *
              <input className={inputClass} type="number" min={1} max={120} value={rules.paymentGraceMinutes} onChange={(event) => setRules({ ...rules, paymentGraceMinutes: event.target.valueAsNumber })} required />
            </label>
            <label className={fieldClass}>
              Default minimum guests *
              <input className={inputClass} type="number" min={1} max={500} value={rules.minGuests} onChange={(event) => setRules({ ...rules, minGuests: event.target.valueAsNumber })} required />
            </label>
            <label className={fieldClass}>
              Slot length (minutes) *
              <input className={inputClass} type="number" min={15} max={240} value={rules.slotMinutes} onChange={(event) => setRules({ ...rules, slotMinutes: event.target.valueAsNumber })} required />
            </label>
            <label className={fieldClass}>
              Reschedule until (hours before start) *
              <input className={inputClass} type="number" min={0} max={720} value={rules.rescheduleCutoffHours} onChange={(event) => setRules({ ...rules, rescheduleCutoffHours: event.target.valueAsNumber })} required />
            </label>
            <label className={fieldClass}>
              Cancel until (hours before start) *
              <input className={inputClass} type="number" min={0} max={720} value={rules.cancellationCutoffHours} onChange={(event) => setRules({ ...rules, cancellationCutoffHours: event.target.valueAsNumber })} required />
            </label>
            <label className={fieldClass}>
              Cancellation *
              <select className={inputClass} value={rules.cancellationMode} onChange={(event) => setRules({ ...rules, cancellationMode: event.target.value === 'APPROVAL' ? 'APPROVAL' : 'AUTO' })}>
                <option value="AUTO">Automatic</option>
                <option value="APPROVAL">Staff approval</option>
              </select>
            </label>
            <label className={fieldClass}>
              Cancellation fee (percent) *
              <input className={inputClass} type="number" min={0} max={100} value={rules.cancellationFeePercent} onChange={(event) => setRules({ ...rules, cancellationFeePercent: event.target.valueAsNumber })} required />
            </label>
          </div>
          <p className="m-0 text-sm text-muted">0 means the customer can cancel until the visit starts. A fee of 0 refunds the full amount paid inside the window. After the window, customers cannot cancel. Staff still can, and that refund is zero unless they enter an amount.</p>
          <label className={fieldClass}>
            Refund policy *
            <textarea className={inputClass} rows={3} value={rules.refundPolicy} onChange={(event) => setRules({ ...rules, refundPolicy: event.target.value })} required />
          </label>
          <FormError message={error} />
          {saved && <p className="m-0 text-sm text-mint">Booking rules saved.</p>}
          {canEdit && (
            <div className="flex justify-end">
              <button type="submit" className={toolbarPrimaryButtonClass('px-5')} disabled={saving}>
                {saving ? 'Saving…' : 'Save rules'}
              </button>
            </div>
          )}
        </form>
      )}
    </>
  );
}
