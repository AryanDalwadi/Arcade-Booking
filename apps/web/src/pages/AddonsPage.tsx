import { useEffect, useState } from 'react';
import type { AddonCategory, AddonPricingModel, PartyAddon } from '@arcade/contracts';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { FormError, errorMessage, onSubmit } from '../components/PackageFields';
import {
  PageTitle,
  ResourceMessage,
  Select,
  fieldClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
  tableClass,
  tableWrapClass,
  tdClass,
  textButtonClass,
  thClass,
  toolbarPrimaryButtonClass,
} from '../components/ui';
import {
  centsFromRupees,
  createAddon,
  deleteAddon,
  formatInr,
  listAddonCategories,
  listAddons,
  rupeesFromCents,
  updateAddon,
} from '../features/partiesApi';
import { useMenuAccess } from '../features/menuAccess';

const models: Array<{ value: AddonPricingModel; label: string }> = [
  { value: 'FIXED', label: 'Fixed price per booking' },
  { value: 'PER_GUEST', label: 'Price per guest' },
  { value: 'PER_UNIT', label: 'Price per unit' },
];

type ChoiceDraft = { name: string; price: string; maxQty: number };

type Draft = {
  categoryId: string;
  name: string;
  description: string;
  imageUrl: string;
  pricingModel: AddonPricingModel;
  price: string;
  unitLabel: string;
  minQty: number;
  maxQty: number;
  cutoffHours: number;
  active: boolean;
  sizes: ChoiceDraft[];
  toppings: ChoiceDraft[];
};

const emptyChoice: ChoiceDraft = { name: '', price: '', maxQty: 5 };

const empty: Draft = {
  categoryId: '',
  name: '',
  description: '',
  imageUrl: '',
  pricingModel: 'FIXED',
  price: '',
  unitLabel: '',
  minQty: 1,
  maxQty: 1,
  cutoffHours: 0,
  active: true,
  sizes: [],
  toppings: [],
};

export function AddonsPage() {
  const { canAdd, canEdit, canDelete } = useMenuAccess('/admin/addons');
  const [rows, setRows] = useState<PartyAddon[]>([]);
  const [categories, setCategories] = useState<AddonCategory[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [selected, setSelected] = useState<PartyAddon | null>(null);
  const [draft, setDraft] = useState(empty);
  const [deleteTarget, setDeleteTarget] = useState<PartyAddon | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function reload() {
    setStatus('loading');
    Promise.all([listAddons(), listAddonCategories()])
      .then(([addons, groups]) => {
        setRows(addons);
        setCategories(groups);
        setStatus('ready');
      })
      .catch((loadError) => {
        setError(errorMessage(loadError, 'Add-ons could not be loaded'));
        setStatus('failed');
      });
  }

  useEffect(() => { reload(); }, []);

  function openCreate() {
    setSelected(null);
    setDraft({ ...empty, categoryId: categories[0]?.id ?? '' });
    setFormError(null);
    setMode('create');
  }

  function openEdit(addon: PartyAddon) {
    setSelected(addon);
    setDraft({
      categoryId: addon.categoryId,
      name: addon.name,
      description: addon.description,
      imageUrl: addon.imageUrl,
      pricingModel: addon.pricingModel,
      price: rupeesFromCents(addon.unitPriceCents),
      unitLabel: addon.unitLabel,
      minQty: addon.minQty,
      maxQty: addon.maxQty,
      cutoffHours: addon.cutoffHours,
      active: addon.active,
      sizes: addon.sizes.map((size) => ({ name: size.name, price: rupeesFromCents(size.priceCents), maxQty: 5 })),
      toppings: addon.toppings.map((topping) => ({ name: topping.name, price: rupeesFromCents(topping.priceCents), maxQty: topping.maxQty })),
    });
    setFormError(null);
    setMode('edit');
  }

  async function save() {
    const unitPriceCents = centsFromRupees(draft.price);
    if (unitPriceCents === null) {
      setFormError('Enter a price in rupees.');
      return;
    }
    if (!draft.categoryId) {
      setFormError('Choose a category.');
      return;
    }
    const sizes = pricedChoices(draft.sizes, 'size');
    const toppings = pricedChoices(draft.toppings, 'topping');
    if ('error' in sizes) {
      setFormError(sizes.error ?? 'Check the sizes.');
      return;
    }
    if ('error' in toppings) {
      setFormError(toppings.error ?? 'Check the toppings.');
      return;
    }
    const shared = {
      categoryId: draft.categoryId,
      name: draft.name.trim(),
      description: draft.description.trim(),
      imageUrl: draft.imageUrl.trim(),
      pricingModel: draft.pricingModel,
      unitPriceCents,
      unitLabel: draft.unitLabel.trim(),
      minQty: draft.pricingModel === 'PER_UNIT' ? draft.minQty : 1,
      maxQty: draft.pricingModel === 'PER_UNIT' ? draft.maxQty : 1,
      cutoffHours: draft.cutoffHours,
      active: draft.active,
      sizes: sizes.items,
      toppings: toppings.items,
    };
    setSaving(true);
    setFormError(null);
    try {
      if (mode === 'create') await createAddon(shared);
      else if (selected) await updateAddon(selected.id, shared);
      setMode('closed');
      reload();
    } catch (saveError) {
      setFormError(errorMessage(saveError, 'Add-on could not be saved'));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await deleteAddon(deleteTarget.id);
      setDeleteTarget(null);
      reload();
    } catch (deleteError) {
      setError(errorMessage(deleteError, 'Add-on could not be deleted'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageTitle
        eyebrow="CELEBRATIONS"
        title="Add-ons"
        action={canAdd ? <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={openCreate}>+ New</button> : undefined}
      />
      <p className="mb-5 max-w-3xl text-sm leading-6 text-muted">
        Optional extras a guest can add to Lite, Classic, or Premium. Add sizes and toppings on the item, then attach it to a venue before it can be sold there.
      </p>
      {status === 'loading' && <ResourceMessage kind="loading">Loading add-ons…</ResourceMessage>}
      {status === 'failed' && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {status === 'ready' && (
        <section className={tableWrapClass}>
          <table className={tableClass}>
            <thead>
              <tr>
                {(canEdit || canDelete) && <th className={thClass}>Actions</th>}
                <th className={thClass}>Name</th>
                <th className={thClass}>Category</th>
                <th className={thClass}>Price</th>
                <th className={thClass}>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td className={tdClass} colSpan={canEdit || canDelete ? 5 : 4}>No add-ons yet.</td></tr>
              )}
              {rows.map((addon) => (
                <tr key={addon.id}>
                  {(canEdit || canDelete) && (
                    <td className={tdClass}>
                      <div className="flex gap-3">
                        {canEdit && <button type="button" className={textButtonClass} onClick={() => openEdit(addon)}>Edit</button>}
                        {canDelete && <button type="button" className={textButtonClass} onClick={() => setDeleteTarget(addon)}>Delete</button>}
                      </div>
                    </td>
                  )}
                  <td className={tdClass}>{addon.name}</td>
                  <td className={tdClass}>{categories.find((item) => item.id === addon.categoryId)?.name ?? '—'}</td>
                  <td className={tdClass}>{priceSentence(addon)}</td>
                  <td className={tdClass}>{addon.active ? 'Active' : 'Hidden'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <Modal
        open={mode !== 'closed'}
        title={mode === 'create' ? 'New add-on' : 'Edit add-on'}
        onClose={() => setMode('closed')}
        wider
        footer={(
          <>
            <button type="button" className={secondaryButtonClass()} onClick={() => setMode('closed')}>Cancel</button>
            <button type="submit" form="addon-form" className={primaryButtonClass('w-auto min-w-[88px]')} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
      >
        <form id="addon-form" className="grid gap-x-4 gap-y-3 md:grid-cols-2 [&_input]:py-2.5 [&_select]:py-2.5 [&_textarea]:py-2.5" onSubmit={onSubmit(save)}>
          <label className={fieldClass}>
            Category *
            <Select value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })} required>
              <option value="">Choose</option>
              {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </Select>
          </label>
          <label className={fieldClass}>
            Name *
            <input className={inputClass} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required />
          </label>
          <label className={fieldClass}>
            Pricing *
            <Select value={draft.pricingModel} onChange={(event) => setDraft({ ...draft, pricingModel: event.target.value as AddonPricingModel })}>
              {models.map((model) => <option key={model.value} value={model.value}>{model.label}</option>)}
            </Select>
          </label>
          <label className={fieldClass}>
            Price (₹) *
            <input className={inputClass} inputMode="decimal" value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} required />
          </label>
          <label className={fieldClass}>
            Description
            <textarea className={inputClass} rows={2} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
          </label>
          <label className={fieldClass}>
            Image URL
            <input className={inputClass} value={draft.imageUrl} onChange={(event) => setDraft({ ...draft, imageUrl: event.target.value })} placeholder="https://" />
          </label>
          {draft.pricingModel === 'PER_UNIT' && (
            <div className="grid gap-3 sm:grid-cols-3 md:col-span-2">
              <label className={fieldClass}>
                Unit label
                <input className={inputClass} value={draft.unitLabel} onChange={(event) => setDraft({ ...draft, unitLabel: event.target.value })} placeholder="pizza" />
              </label>
              <label className={fieldClass}>
                Minimum quantity
                <input className={inputClass} type="number" min={1} value={draft.minQty} onChange={(event) => setDraft({ ...draft, minQty: event.target.valueAsNumber || 1 })} />
              </label>
              <label className={fieldClass}>
                Maximum quantity
                <input className={inputClass} type="number" min={1} value={draft.maxQty} onChange={(event) => setDraft({ ...draft, maxQty: event.target.valueAsNumber || 1 })} />
              </label>
            </div>
          )}
          <label className={fieldClass}>
            Notice required (hours)
            <input className={inputClass} type="number" min={0} max={720} value={draft.cutoffHours} onChange={(event) => setDraft({ ...draft, cutoffHours: event.target.valueAsNumber || 0 })} />
          </label>
          <label className={fieldClass}>
            Status
            <Select value={draft.active ? 'yes' : 'no'} onChange={(event) => setDraft({ ...draft, active: event.target.value === 'yes' })}>
              <option value="yes">Active</option>
              <option value="no">Hidden</option>
            </Select>
          </label>
          <div className="grid gap-4 md:col-span-2 md:grid-cols-2">
            <ChoiceList
              title="Sizes"
              hint="The guest pays the size price instead of the price above."
              rows={draft.sizes}
              onChange={(sizes) => setDraft({ ...draft, sizes })}
            />
            <ChoiceList
              title="Toppings"
              hint="Each price is for one portion."
              rows={draft.toppings}
              showMax
              onChange={(toppings) => setDraft({ ...draft, toppings })}
            />
          </div>
          <div className="md:col-span-2">
            <FormError message={formError} />
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete add-on?"
        message="Venues will no longer be able to sell it. Past bookings keep the price they already accepted."
        confirmLabel="Delete"
        loading={saving}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}

function ChoiceList({ title, hint, rows, showMax = false, onChange }: {
  title: string;
  hint: string;
  rows: ChoiceDraft[];
  showMax?: boolean;
  onChange: (rows: ChoiceDraft[]) => void;
}) {
  function update(index: number, patch: Partial<ChoiceDraft>) {
    onChange(rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  }
  return (
    <div className="grid gap-2">
      <p className="m-0 text-sm font-semibold">{title}</p>
      <p className="m-0 text-sm text-muted">{hint}</p>
      {rows.map((row, index) => (
        <div key={index} className={`grid items-center gap-2 ${showMax ? 'grid-cols-[1fr_96px_72px_auto]' : 'grid-cols-[1fr_96px_auto]'}`}>
          <input className={inputClass} aria-label={`${title} name`} placeholder="Name" value={row.name} onChange={(event) => update(index, { name: event.target.value })} />
          <input className={inputClass} aria-label={`${title} price`} inputMode="decimal" placeholder="₹" value={row.price} onChange={(event) => update(index, { price: event.target.value })} />
          {showMax && (
            <input className={inputClass} aria-label={`${title} maximum`} type="number" min={1} max={20} title="Maximum" value={row.maxQty} onChange={(event) => update(index, { maxQty: event.target.valueAsNumber || 1 })} />
          )}
          <button type="button" className={textButtonClass} onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))}>Remove</button>
        </div>
      ))}
      <button type="button" className={secondaryButtonClass('w-auto')} onClick={() => onChange([...rows, { ...emptyChoice }])}>Add {title.toLowerCase().replace(/s$/, '')}</button>
    </div>
  );
}

function pricedChoices(rows: ChoiceDraft[], label: string) {
  const items: Array<{ name: string; priceCents: number; maxQty: number }> = [];
  for (const row of rows) {
    if (!row.name.trim() && !row.price.trim()) continue;
    if (!row.name.trim()) return { error: `Enter a ${label} name.` };
    const priceCents = centsFromRupees(row.price);
    if (priceCents === null) return { error: `Enter the ${label} price in rupees.` };
    const maxQty = Number.isInteger(row.maxQty) && row.maxQty >= 1 && row.maxQty <= 20 ? row.maxQty : 5;
    items.push({ name: row.name.trim(), priceCents, maxQty });
  }
  const names = items.map((item) => item.name.toLowerCase());
  if (new Set(names).size !== names.length) return { error: `Each ${label} name can be used once.` };
  return { items };
}

function priceSentence(addon: PartyAddon) {
  if (addon.sizes.length > 0) return addon.sizes.map((size) => `${size.name} ${formatInr(size.priceCents)}`).join(', ');
  const money = formatInr(addon.unitPriceCents);
  if (addon.pricingModel === 'PER_GUEST') return `${money} per guest`;
  if (addon.pricingModel === 'PER_UNIT') return `${money} per ${addon.unitLabel || 'unit'}`;
  return `${money} per booking`;
}
