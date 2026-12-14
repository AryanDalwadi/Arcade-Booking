import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from '../api';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { TableFooter } from '../components/TableFooter';
import {
  ActiveStatusCell,
  CheckboxField,
  PageTitle,
  ResourceMessage,
  Select,
  fieldClass,
  inputClass,
  secondaryButtonClass,
  tableClass,
  tableWrapClass,
  tdClass,
  textButtonClass,
  thClass,
  toolbarPrimaryButtonClass,
} from '../components/ui';
import { useMenuAccess } from '../features/menuAccess';

type Offer = {
  id: string;
  code: string | null;
  name: string;
  description: string;
  visibility: 'PUBLIC' | 'PRIVATE';
  discountType: 'PERCENT' | 'FIXED';
  target: 'ORDER' | 'PACKAGE' | 'ADDON';
  percent: number | null;
  discountRupees: number | null;
  minSubtotalRupees: number;
  maxDiscountRupees: number | null;
  startsOn: string;
  endsOn: string;
  usageLimit: number | null;
  perCustomerLimit: number;
  bookingKinds: Array<'PARTY' | 'MACHINE'>;
  weekdayMode: 'ANY' | 'WEEKDAY' | 'WEEKEND';
  firstBookingOnly: boolean;
  birthdayMonthOnly: boolean;
  tierCodes: string[];
  stackWithPromotion: boolean;
  stackWithLoyalty: boolean;
  stackWithCoupon: boolean;
  active: boolean;
  archived: boolean;
  venueIds: string[];
  packageCodes: string[];
  addonIds: string[];
  customerIds: string[];
  priority: number;
};

type Report = {
  coupons: Array<{ id: string; code: string; uses: number; discountRupees: number; active: boolean; expired: boolean; unused: boolean }>;
  promotions: Array<{ id: string; name: string; uses: number; discountRupees: number; active: boolean; expired: boolean; unused: boolean }>;
  paidBookingRupees: number;
  unusedActive: string[];
  expired: string[];
  unusedActivePromotions: string[];
  expiredPromotions: string[];
  customers: Array<{
    userId: string;
    couponUses: number;
    promotionUses: number;
    couponDiscountRupees: number;
    promotionDiscountRupees: number;
    discountRupees: number;
  }>;
};

type Section = 'coupons' | 'promotions' | 'report';
type DialogMode = 'closed' | 'create' | 'edit';
type Draft = {
  code: string;
  name: string;
  description: string;
  visibility: 'PUBLIC' | 'PRIVATE';
  discountType: 'PERCENT' | 'FIXED';
  target: 'ORDER' | 'PACKAGE' | 'ADDON';
  percent: string;
  discountRupees: string;
  minSubtotalRupees: string;
  maxDiscountRupees: string;
  startsOn: string;
  endsOn: string;
  usageLimit: string;
  perCustomerLimit: string;
  party: boolean;
  machine: boolean;
  weekdayMode: 'ANY' | 'WEEKDAY' | 'WEEKEND';
  firstBookingOnly: boolean;
  birthdayMonthOnly: boolean;
  tierCodes: string;
  stackWithPromotion: boolean;
  stackWithLoyalty: boolean;
  stackWithCoupon: boolean;
  active: boolean;
  priority: string;
  venueIds: string;
  packageCodes: string;
  addonIds: string;
};

const emptyDraft: Draft = {
  code: '',
  name: '',
  description: '',
  visibility: 'PRIVATE',
  discountType: 'PERCENT',
  target: 'ORDER',
  percent: '10',
  discountRupees: '',
  minSubtotalRupees: '0',
  maxDiscountRupees: '',
  startsOn: '',
  endsOn: '',
  usageLimit: '',
  perCustomerLimit: '1',
  party: true,
  machine: true,
  weekdayMode: 'ANY',
  firstBookingOnly: false,
  birthdayMonthOnly: false,
  tierCodes: '',
  stackWithPromotion: true,
  stackWithLoyalty: true,
  stackWithCoupon: true,
  active: true,
  priority: '100',
  venueIds: '',
  packageCodes: '',
  addonIds: '',
};

function customerLabel(names: Map<string, string> | null, userId: string) {
  if (!names) return userId;
  const name = names.get(userId)?.trim();
  return name || 'Unknown customer';
}

function money(rupees: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(rupees);
}

export function CouponsPage() {
  const { canAdd, canEdit } = useMenuAccess('/admin/coupons');
  const [section, setSection] = useState<Section>('coupons');
  const [coupons, setCoupons] = useState<Offer[]>([]);
  const [promotions, setPromotions] = useState<Offer[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [customerNames, setCustomerNames] = useState<Map<string, string> | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editing, setEditing] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogMode>('closed');
  const [archiveTarget, setArchiveTarget] = useState<Offer | null>(null);
  const [copyCode, setCopyCode] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [dense, setDense] = useState(false);

  function load() {
    setStatus('loading');
    Promise.all([
      api<{ data: Offer[] }>('/api/booking/coupons'),
      api<{ data: Offer[] }>('/api/booking/promotions'),
      api<{ data: Report }>('/api/booking/offers/report'),
      api<{ data: Array<{ id: string; displayName: string }> }>('/api/identity/users').catch(() => null),
    ]).then(([couponBody, promotionBody, reportBody, usersBody]) => {
      setCoupons(couponBody.data);
      setPromotions(promotionBody.data);
      setReport(reportBody.data);
      setCustomerNames(usersBody ? new Map(usersBody.data.map((user) => [user.id, user.displayName])) : null);
      setStatus('ready');
    }).catch((reason: unknown) => {
      setError(reason instanceof ApiError ? reason.message : 'Offers could not be loaded');
      setStatus('failed');
    });
  }

  useEffect(load, []);

  function openCreate() {
    setEditing(null);
    setDraft(emptyDraft);
    setCopyCode('');
    setError('');
    setDialog('create');
  }

  function closeDialog() {
    setDialog('closed');
    setEditing(null);
    setDraft(emptyDraft);
    setError('');
  }

  function edit(offer: Offer) {
    setEditing(offer.id);
    setCopyCode('');
    setError('');
    setDialog('edit');
    setDraft({
      ...emptyDraft,
      code: offer.code ?? '',
      name: offer.name,
      description: offer.description,
      visibility: offer.visibility,
      discountType: offer.discountType,
      target: offer.target,
      percent: offer.percent == null ? '' : String(offer.percent),
      discountRupees: offer.discountRupees == null ? '' : String(offer.discountRupees),
      minSubtotalRupees: String(offer.minSubtotalRupees),
      maxDiscountRupees: offer.maxDiscountRupees == null ? '' : String(offer.maxDiscountRupees),
      startsOn: offer.startsOn,
      endsOn: offer.endsOn,
      usageLimit: offer.usageLimit == null ? '' : String(offer.usageLimit),
      perCustomerLimit: String(offer.perCustomerLimit),
      party: offer.bookingKinds.includes('PARTY'),
      machine: offer.bookingKinds.includes('MACHINE'),
      weekdayMode: offer.weekdayMode,
      firstBookingOnly: offer.firstBookingOnly,
      birthdayMonthOnly: offer.birthdayMonthOnly,
      tierCodes: offer.tierCodes.join(', '),
      stackWithPromotion: offer.stackWithPromotion,
      stackWithLoyalty: offer.stackWithLoyalty,
      stackWithCoupon: offer.stackWithCoupon,
      active: offer.active,
      priority: String(offer.priority),
      venueIds: offer.venueIds.join(', '),
      packageCodes: offer.packageCodes.join(', '),
      addonIds: offer.addonIds.join(', '),
    });
  }

  async function save(event: FormEvent, kind: 'coupon' | 'promotion') {
    event.preventDefault();
    if (dialog === 'create' ? !(canAdd || canEdit) : !canEdit) return;
    setNotice('');
    setError('');
    const bookingKinds = [draft.party ? 'PARTY' : '', draft.machine ? 'MACHINE' : ''].filter(Boolean);
    const body = {
      ...(kind === 'coupon' ? { code: draft.code } : { name: draft.name }),
      description: draft.description,
      visibility: draft.visibility,
      discountType: draft.discountType,
      target: draft.target,
      ...(draft.discountType === 'PERCENT' ? { percent: Number(draft.percent) } : { discountRupees: Number(draft.discountRupees) }),
      minSubtotalRupees: Number(draft.minSubtotalRupees || 0),
      maxDiscountRupees: draft.maxDiscountRupees ? Number(draft.maxDiscountRupees) : null,
      startsOn: draft.startsOn,
      endsOn: draft.endsOn,
      usageLimit: draft.usageLimit ? Number(draft.usageLimit) : null,
      perCustomerLimit: Number(draft.perCustomerLimit || (kind === 'coupon' ? 1 : 100)),
      bookingKinds,
      weekdayMode: draft.weekdayMode,
      firstBookingOnly: draft.firstBookingOnly,
      birthdayMonthOnly: draft.birthdayMonthOnly,
      tierCodes: splitList(draft.tierCodes),
      stackWithPromotion: draft.stackWithPromotion,
      stackWithLoyalty: draft.stackWithLoyalty,
      stackWithCoupon: draft.stackWithCoupon,
      active: draft.active,
      priority: Number(draft.priority || 100),
      venueIds: splitList(draft.venueIds),
      packageCodes: splitList(draft.packageCodes),
      addonIds: splitList(draft.addonIds),
      customerIds: [],
    };
    try {
      const path = kind === 'coupon' ? '/api/booking/coupons' : '/api/booking/promotions';
      await api(editing ? `${path}/${editing}` : path, { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      setNotice(editing ? 'Saved.' : 'Created.');
      closeDialog();
      load();
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'That offer could not be saved');
    }
  }

  async function archive(id: string) {
    if (!canEdit) return;
    const path = section === 'coupons' ? 'coupons' : 'promotions';
    await api(`/api/booking/${path}/${id}/archive`, { method: 'POST', body: '{}' });
    setArchiveTarget(null);
    setNotice('Archived. Existing redemptions stay on the report.');
    load();
  }

  async function duplicate(id: string) {
    if (!canEdit || copyCode.trim().length < 2) return;
    await api(`/api/booking/coupons/${id}/duplicate`, { method: 'POST', body: JSON.stringify({ code: copyCode.trim() }) });
    setCopyCode('');
    setNotice('Copied as an inactive code.');
    closeDialog();
    load();
  }

  const kind = section === 'coupons' ? 'coupon' : 'promotion';
  const rows = section === 'coupons' ? coupons : promotions;
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const cellClass = dense ? `${tdClass} !py-2` : tdClass;
  const canCreate = canAdd || canEdit;

  return (
    <>
      <PageTitle
        eyebrow="Offers"
        title={section === 'promotions' ? 'Promotions' : section === 'report' ? 'Offer report' : 'Coupons'}
        action={section !== 'report' && canCreate ? (
          <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={openCreate}>+ New</button>
        ) : undefined}
      />
      <div className="mb-5 flex flex-wrap gap-2">
        {(['coupons', 'promotions', 'report'] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={section === item ? toolbarPrimaryButtonClass() : secondaryButtonClass()}
            onClick={() => { setSection(item); setPage(1); if (dialog !== 'closed') closeDialog(); }}
          >
            {item === 'coupons' ? 'Coupons' : item === 'promotions' ? 'Promotions' : 'Report'}
          </button>
        ))}
      </div>
      {status === 'loading' && <ResourceMessage kind="loading">Loading offers…</ResourceMessage>}
      {status === 'failed' && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {notice && status === 'ready' && <ResourceMessage kind="success">{notice}</ResourceMessage>}
      {status === 'ready' && section !== 'report' && (
        <section className={tableWrapClass}>
          <table className={tableClass}>
            <thead>
              <tr>
                {canEdit && <th className={thClass}>Actions</th>}
                <th className={thClass}>Sr. No.</th>
                <th className={thClass}>{section === 'coupons' ? 'Code' : 'Name'}</th>
                <th className={thClass}>Discount</th>
                <th className={thClass}>Dates</th>
                <th className={thClass}>Options</th>
                <th className={thClass}>Status</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 && (
                <tr>
                  <td className={cellClass} colSpan={canEdit ? 7 : 6}>No {section} yet.</td>
                </tr>
              )}
              {pageRows.map((offer, index) => (
                <tr key={offer.id} className="hover:bg-white/2">
                  {canEdit && (
                    <td className={cellClass}>
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        <button type="button" className={textButtonClass} onClick={() => edit(offer)}>Edit</button>
                        {!offer.archived && (
                          <button type="button" className={textButtonClass} onClick={() => setArchiveTarget(offer)}>Archive</button>
                        )}
                      </div>
                    </td>
                  )}
                  <td className={cellClass}>{(currentPage - 1) * pageSize + index + 1}</td>
                  <td className={cellClass}>
                    <div className="font-medium text-white">{offer.code || offer.name}</div>
                    {offer.description && <div className="mt-1 text-xs text-muted">{offer.description}</div>}
                  </td>
                  <td className={cellClass}>{labelOffer(offer)}</td>
                  <td className={`${cellClass} whitespace-nowrap`}>{offer.startsOn} to {offer.endsOn}</td>
                  <td className={cellClass}>{ruleSummary(offer)}</td>
                  <td className={cellClass}>
                    {offer.archived ? <span className="text-muted">Archived</span> : <ActiveStatusCell active={offer.active} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <TableFooter
            dense={dense}
            onDenseChange={setDense}
            pageSize={pageSize}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            totalRecords={rows.length}
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </section>
      )}
      {status === 'ready' && section === 'report' && report && (
        <div className="grid gap-4">
          <p className="m-0 text-sm text-mist">Paid booking total after redemption: {money(report.paidBookingRupees)}</p>
          <h2 className="m-0 text-lg">Coupons</h2>
          <p className="m-0 text-sm text-mist">Unused active codes: {report.unusedActive.join(', ') || 'None'}</p>
          <p className="m-0 text-sm text-mist">Expired codes: {report.expired.join(', ') || 'None'}</p>
          <section className={tableWrapClass}>
            <table className={tableClass}>
              <thead><tr><th className={thClass}>Code</th><th className={thClass}>Uses</th><th className={thClass}>Discount</th></tr></thead>
              <tbody>
                {report.coupons.length === 0 && <tr><td className={tdClass} colSpan={3}>No coupons yet.</td></tr>}
                {report.coupons.map((row) => (
                  <tr key={row.id}><td className={tdClass}>{row.code}</td><td className={tdClass}>{row.uses}</td><td className={tdClass}>{money(row.discountRupees)}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
          <h2 className="m-0 text-lg">Promotions</h2>
          <p className="m-0 text-sm text-mist">Unused active promotions: {(report.unusedActivePromotions ?? []).join(', ') || 'None'}</p>
          <p className="m-0 text-sm text-mist">Expired promotions: {(report.expiredPromotions ?? []).join(', ') || 'None'}</p>
          <section className={tableWrapClass}>
            <table className={tableClass}>
              <thead><tr><th className={thClass}>Name</th><th className={thClass}>Uses</th><th className={thClass}>Discount</th></tr></thead>
              <tbody>
                {(report.promotions ?? []).length === 0 && <tr><td className={tdClass} colSpan={3}>No promotions yet.</td></tr>}
                {(report.promotions ?? []).map((row) => (
                  <tr key={row.id}><td className={tdClass}>{row.name}</td><td className={tdClass}>{row.uses}</td><td className={tdClass}>{money(row.discountRupees)}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
          <h2 className="m-0 text-lg">By customer</h2>
          <section className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Customer</th>
                  <th className={thClass}>Coupon discount</th>
                  <th className={thClass}>Promotion discount</th>
                  <th className={thClass}>Total</th>
                </tr>
              </thead>
              <tbody>
                {report.customers.length === 0 && <tr><td className={tdClass} colSpan={4}>No customer redemptions yet.</td></tr>}
                {report.customers.map((row) => (
                  <tr key={row.userId}>
                    <td className={tdClass}>{customerLabel(customerNames, row.userId)}</td>
                    <td className={tdClass}>{money(row.couponDiscountRupees)}</td>
                    <td className={tdClass}>{money(row.promotionDiscountRupees)}</td>
                    <td className={tdClass}>{money(row.discountRupees)}</td>
                  </tr>
                ))}
                {report.customers.length > 0 && (
                  <tr>
                    <td className={`${tdClass} font-semibold`}>Total</td>
                    <td className={`${tdClass} font-semibold`}>{money(report.customers.reduce((sum, row) => sum + row.couponDiscountRupees, 0))}</td>
                    <td className={`${tdClass} font-semibold`}>{money(report.customers.reduce((sum, row) => sum + row.promotionDiscountRupees, 0))}</td>
                    <td className={`${tdClass} font-semibold`}>{money(report.customers.reduce((sum, row) => sum + row.discountRupees, 0))}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}
      <Modal
        open={dialog !== 'closed'}
        wide
        title={dialog === 'edit' ? `Edit ${kind}` : `New ${kind}`}
        subtitle={dialog === 'edit' ? (draft.code || draft.name) : undefined}
        onClose={closeDialog}
        footer={(
          <>
            <button type="button" className={secondaryButtonClass()} onClick={closeDialog}>Cancel</button>
            {canCreate && (
              <button type="submit" form="offer-form" className={toolbarPrimaryButtonClass('min-w-[88px]')}>
                {dialog === 'edit' ? 'Save' : 'Create'}
              </button>
            )}
          </>
        )}
      >
        <form id="offer-form" className="grid gap-4 md:grid-cols-2" onSubmit={(event) => void save(event, kind)}>
          {section === 'coupons'
            ? <label className={fieldClass}>Code<input className={inputClass} value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value })} required /></label>
            : <label className={fieldClass}>Name<input className={inputClass} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required /></label>}
          <label className={fieldClass}>Description<input className={inputClass} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
          <label className={fieldClass}>Discount
            <Select value={draft.discountType} onChange={(event) => setDraft({ ...draft, discountType: event.target.value as Draft['discountType'] })}>
              <option value="PERCENT">Percent</option>
              <option value="FIXED">Fixed rupees</option>
            </Select>
          </label>
          {draft.discountType === 'PERCENT'
            ? <label className={fieldClass}>Percent<input className={inputClass} type="number" min={1} max={100} value={draft.percent} onChange={(event) => setDraft({ ...draft, percent: event.target.value })} required /></label>
            : <label className={fieldClass}>Rupees off<input className={inputClass} type="number" min={1} step="0.01" value={draft.discountRupees} onChange={(event) => setDraft({ ...draft, discountRupees: event.target.value })} required /></label>}
          <label className={fieldClass}>Applies to
            <Select value={draft.target} onChange={(event) => setDraft({ ...draft, target: event.target.value as Draft['target'] })}>
              <option value="ORDER">Package and add-ons</option>
              <option value="PACKAGE">Package only</option>
              <option value="ADDON">Add-ons only</option>
            </Select>
          </label>
          <label className={fieldClass}>Minimum spend in rupees<input className={inputClass} type="number" min={0} step="0.01" value={draft.minSubtotalRupees} onChange={(event) => setDraft({ ...draft, minSubtotalRupees: event.target.value })} /></label>
          <label className={fieldClass}>Maximum discount in rupees<input className={inputClass} type="number" min={0} step="0.01" value={draft.maxDiscountRupees} onChange={(event) => setDraft({ ...draft, maxDiscountRupees: event.target.value })} /></label>
          <label className={fieldClass}>Starts<input className={inputClass} type="date" value={draft.startsOn} onChange={(event) => setDraft({ ...draft, startsOn: event.target.value })} required /></label>
          <label className={fieldClass}>Ends<input className={inputClass} type="date" value={draft.endsOn} onChange={(event) => setDraft({ ...draft, endsOn: event.target.value })} required /></label>
          <label className={fieldClass}>Total uses<input className={inputClass} type="number" min={1} value={draft.usageLimit} onChange={(event) => setDraft({ ...draft, usageLimit: event.target.value })} /></label>
          <label className={fieldClass}>Uses per customer<input className={inputClass} type="number" min={1} value={draft.perCustomerLimit} onChange={(event) => setDraft({ ...draft, perCustomerLimit: event.target.value })} /></label>
          {section === 'promotions' && <label className={fieldClass}>Priority<input className={inputClass} type="number" min={1} value={draft.priority} onChange={(event) => setDraft({ ...draft, priority: event.target.value })} /></label>}
          <label className={fieldClass}>Weekdays
            <Select value={draft.weekdayMode} onChange={(event) => setDraft({ ...draft, weekdayMode: event.target.value as Draft['weekdayMode'] })}>
              <option value="ANY">Any day</option>
              <option value="WEEKDAY">Monday to Friday</option>
              <option value="WEEKEND">Saturday and Sunday</option>
            </Select>
          </label>
          <label className={fieldClass}>Package codes, blank for all<input className={inputClass} value={draft.packageCodes} onChange={(event) => setDraft({ ...draft, packageCodes: event.target.value })} /></label>
          <label className={fieldClass}>Add-on ids, blank for every add-on<input className={inputClass} value={draft.addonIds} onChange={(event) => setDraft({ ...draft, addonIds: event.target.value })} /></label>
          <label className={fieldClass}>Venue ids, blank for every venue<input className={inputClass} value={draft.venueIds} onChange={(event) => setDraft({ ...draft, venueIds: event.target.value })} /></label>
          <label className={fieldClass}>Membership codes<input className={inputClass} value={draft.tierCodes} onChange={(event) => setDraft({ ...draft, tierCodes: event.target.value })} /></label>
          <div className="grid gap-3 md:col-span-2 md:grid-cols-2">
            <CheckboxField label="Party bookings" checked={draft.party} onChange={(checked) => setDraft({ ...draft, party: checked })} />
            <CheckboxField label="Machine bookings" checked={draft.machine} onChange={(checked) => setDraft({ ...draft, machine: checked })} />
            <CheckboxField label="Show before a code is typed" checked={draft.visibility === 'PUBLIC'} onChange={(checked) => setDraft({ ...draft, visibility: checked ? 'PUBLIC' : 'PRIVATE' })} />
            <CheckboxField label="First booking only" checked={draft.firstBookingOnly} onChange={(checked) => setDraft({ ...draft, firstBookingOnly: checked })} />
            <CheckboxField label="Birthday month only" checked={draft.birthdayMonthOnly} onChange={(checked) => setDraft({ ...draft, birthdayMonthOnly: checked })} />
            <CheckboxField label="Allow reward points" checked={draft.stackWithLoyalty} onChange={(checked) => setDraft({ ...draft, stackWithLoyalty: checked })} />
            <CheckboxField label="Active" checked={draft.active} onChange={(checked) => setDraft({ ...draft, active: checked })} />
          </div>
          {dialog === 'edit' && section === 'coupons' && editing && canEdit && (
            <div className="grid gap-2 border-t border-line pt-4 md:col-span-2">
              <p className="m-0 text-xs text-muted">Copy this coupon as a new inactive code.</p>
              <div className="flex flex-wrap gap-2">
                <input className={`${inputClass} max-w-xs`} placeholder="New code" value={copyCode} onChange={(event) => setCopyCode(event.target.value)} />
                <button type="button" className={secondaryButtonClass()} onClick={() => void duplicate(editing)}>Duplicate</button>
              </div>
            </div>
          )}
          {error && <p className="m-0 text-sm text-rose-300 md:col-span-2">{error}</p>}
        </form>
      </Modal>
      <ConfirmDialog
        open={archiveTarget !== null}
        title="Archive this offer?"
        message={archiveTarget ? `${archiveTarget.code || archiveTarget.name} stays on past bookings and drops out of new ones.` : ''}
        confirmLabel="Archive"
        onConfirm={() => { if (archiveTarget) void archive(archiveTarget.id); }}
        onCancel={() => setArchiveTarget(null)}
      />
    </>
  );
}

function splitList(value: string) {
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

function offerFlags(offer: Offer) {
  return [
    { label: 'Party bookings', checked: offer.bookingKinds.includes('PARTY') },
    { label: 'Machine bookings', checked: offer.bookingKinds.includes('MACHINE') },
    { label: 'Show before a code is typed', checked: offer.visibility === 'PUBLIC' },
    { label: 'First booking only', checked: offer.firstBookingOnly },
    { label: 'Birthday month only', checked: offer.birthdayMonthOnly },
    { label: 'Allow reward points', checked: offer.stackWithLoyalty },
    { label: 'Active', checked: offer.active && !offer.archived },
  ];
}

function ruleSummary(offer: Offer) {
  const labels = offerFlags(offer)
    .filter((flag) => flag.checked && flag.label !== 'Active')
    .map((flag) => flag.label);
  return labels.length > 0 ? labels.join(', ') : '—';
}

function labelOffer(offer: Offer) {
  const amount = offer.discountType === 'PERCENT' ? `${offer.percent}%` : money(offer.discountRupees ?? 0);
  const target = offer.target === 'ADDON' ? 'add-ons' : offer.target === 'PACKAGE' ? 'package' : 'order';
  return `${amount} off the ${target}`;
}
