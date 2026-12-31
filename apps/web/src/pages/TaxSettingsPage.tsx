import { useEffect, useState } from 'react';
import type { TaxSettings } from '@arcade/contracts';
import { FormError, errorMessage, onSubmit } from '../components/PackageFields';
import {
  PageTitle,
  ResourceMessage,
  fieldClass,
  inputClass,
  toolbarPrimaryButtonClass,
} from '../components/ui';
import { getTaxSettings, saveTaxSettings } from '../features/partiesApi';
import { useMenuAccess } from '../features/menuAccess';

const empty: TaxSettings = {
  enabled: false,
  gstRateBps: 1800,
  cgstRateBps: 900,
  sgstRateBps: 900,
  igstRateBps: 1800,
  mode: 'EXCLUSIVE',
  supplierState: 'Gujarat',
  placeOfSupplyState: 'Gujarat',
  effectiveDate: '2026-12-21',
  gatewayFeeBps: 200,
  gatewayTaxBps: 1800,
};

export function TaxSettingsPage() {
  const rulesAccess = useMenuAccess('/admin/booking-rules');
  const taxAccess = useMenuAccess('/admin/tax-settings');
  const canEdit = rulesAccess.canEdit || taxAccess.canEdit;
  const [settings, setSettings] = useState<TaxSettings>(empty);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getTaxSettings()
      .then((loaded) => {
        if (cancelled) return;
        setSettings({ ...empty, ...loaded });
        setStatus('ready');
      })
      .catch((loadError) => {
        if (cancelled) return;
        setError(errorMessage(loadError, 'Tax settings could not be loaded'));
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
      setSettings(await saveTaxSettings({
        ...settings,
        supplierState: settings.supplierState.trim(),
        placeOfSupplyState: settings.placeOfSupplyState.trim(),
      }));
      setSaved(true);
    } catch (saveError) {
      setError(errorMessage(saveError, 'Tax settings could not be saved'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageTitle eyebrow="TEST MODE" title="Tax settings" />
      <p className="mb-3 max-w-5xl text-sm leading-5 text-muted">
        Test tax stays off until it is turned on. Discounts and reward points come off first. Exclusive mode adds tax on top of that price. Inclusive mode treats the current price as already including tax. The customer address is not used. Receipts stay customer bills.
      </p>
      {status === 'loading' && <ResourceMessage kind="loading">Loading tax settings…</ResourceMessage>}
      {status === 'failed' && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {status === 'ready' && (
        <form className="grid gap-3 rounded-lg border border-line bg-panel p-4" onSubmit={onSubmit(save)}>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={settings.enabled} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} />
            <span>Turn test tax on</span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <PercentField label="GST (percent)" value={settings.gstRateBps} onChange={(gstRateBps) => setSettings({ ...settings, gstRateBps })} />
            <PercentField label="CGST (percent)" value={settings.cgstRateBps} onChange={(cgstRateBps) => setSettings({ ...settings, cgstRateBps })} />
            <PercentField label="SGST (percent)" value={settings.sgstRateBps} onChange={(sgstRateBps) => setSettings({ ...settings, sgstRateBps })} />
            <PercentField label="IGST (percent)" value={settings.igstRateBps} onChange={(igstRateBps) => setSettings({ ...settings, igstRateBps })} />
            <label className={fieldClass}>
              Price mode *
              <select className={inputClass} value={settings.mode} onChange={(event) => setSettings({ ...settings, mode: event.target.value === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE' })}>
                <option value="EXCLUSIVE">Exclusive, tax added on top</option>
                <option value="INCLUSIVE">Inclusive, current price already includes tax</option>
              </select>
            </label>
            <label className={fieldClass}>
              Effective date *
              <input className={inputClass} type="date" value={settings.effectiveDate} onChange={(event) => setSettings({ ...settings, effectiveDate: event.target.value })} required />
            </label>
            <label className={fieldClass}>
              Supplier state *
              <input className={inputClass} value={settings.supplierState} onChange={(event) => setSettings({ ...settings, supplierState: event.target.value })} required />
            </label>
            <label className={fieldClass}>
              Place of supply *
              <input className={inputClass} value={settings.placeOfSupplyState} onChange={(event) => setSettings({ ...settings, placeOfSupplyState: event.target.value })} required />
            </label>
            <PercentField label="Gateway fee (percent)" value={settings.gatewayFeeBps} onChange={(gatewayFeeBps) => setSettings({ ...settings, gatewayFeeBps })} />
            <PercentField label="GST on gateway fee (percent)" value={settings.gatewayTaxBps} onChange={(gatewayTaxBps) => setSettings({ ...settings, gatewayTaxBps })} />
          </div>
          <p className="m-0 text-sm text-muted">CGST plus SGST must equal GST, and IGST must equal GST. The gateway fee is an estimate for admin only. It is not added to the customer bill.</p>
          <FormError message={error} />
          {saved && <p className="m-0 text-sm text-mint">Tax settings saved.</p>}
          {canEdit && (
            <div className="flex justify-end">
              <button type="submit" className={toolbarPrimaryButtonClass('px-5')} disabled={saving}>
                {saving ? 'Saving…' : 'Save tax settings'}
              </button>
            </div>
          )}
        </form>
      )}
    </>
  );
}

function PercentField(props: { label: string; value: number; onChange: (bps: number) => void }) {
  return (
    <label className={fieldClass}>
      {props.label} *
      <input
        className={inputClass}
        type="number"
        min={0}
        max={100}
        step={0.01}
        value={props.value / 100}
        onChange={(event) => props.onChange(Math.round(event.target.valueAsNumber * 100))}
        required
      />
    </label>
  );
}
