import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ApiSuccess } from '@arcade/contracts';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FilterBar, FilterSelect, FilterTextInput } from '../components/FilterBar';
import { Modal } from '../components/Modal';
import { TableFooter } from '../components/TableFooter';
import {
  PageTitle,
  ResourceMessage,
  errorClass,
  fieldClass,
  inputClass,
  noteClass,
  primaryButtonClass,
  secondaryButtonClass,
  Select,
  statusPillClass,
  tableClass,
  tableWrapClass,
  tdClass,
  textButtonClass,
  thClass,
  toolbarPrimaryButtonClass,
} from '../components/ui';
import { createBooking, deleteBooking, fetchBookings, updateBooking, type BookingListItem } from '../features/bookingsSlice';
import { AdminBookingDetail } from './AdminBookingDetail';
import { confirmRazorpayCheckout, createCheckoutOrder, simulateCheckout, syncPaidBooking } from '../features/paymentsSlice';
import { openRazorpayCheckout } from '../features/razorpayCheckout';
import { fetchMachines } from '../features/catalogSlice';
import { fetchUsers } from '../features/identitySlice';
import { listPackageTemplates } from '../features/partiesApi';
import { useMenuAccess } from '../features/menuAccess';
import { api } from '../api';
import { useAppDispatch, useAppSelector } from '../store';

type DialogMode = 'closed' | 'create' | 'edit';

const statusOptions = [
  { value: 'ALL', label: 'All statuses' },
  { value: 'PENDING_PAYMENT', label: 'Pending payment' },
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'PAYMENT_FAILED', label: 'Payment failed' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

export function BookingsPage({ portal }: { portal: 'customer' | 'admin' }) {
  const dispatch = useAppDispatch();
  const user = useAppSelector((state) => state.auth.user);
  const menuRights = useMenuAccess('/admin/bookings');
  const canAdd = portal === 'customer';
  const canEdit = portal === 'customer' || menuRights.canEdit;
  const canDelete = portal === 'customer' || menuRights.canDelete;
  const { machines, status: machinesStatus } = useAppSelector((state) => state.catalog);
  const { users } = useAppSelector((state) => state.identity);
  const { bookings, listStatus, listError, mutationStatus, mutationError } =
    useAppSelector((state) => state.bookings);
  const { payingBookingId, payError } = useAppSelector((state) => state.payments);
  const availableMachines = machines.filter((machine) => machine.status === 'ACTIVE');
  const visibleBookings = useMemo(
    () => portal === 'admin' ? bookings : bookings.filter((booking) => booking.userId === user?.id),
    [bookings, portal, user?.id],
  );

  const [playerFilter, setPlayerFilter] = useState('');
  const [machineFilter, setMachineFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [addonFilter, setAddonFilter] = useState('');
  const [dense, setDense] = useState(false);
  const [pageSize, setPageSize] = useState(15);
  const [page, setPage] = useState(1);
  const [dialogMode, setDialogMode] = useState<DialogMode>('closed');
  const [acceptHigherPrice, setAcceptHigherPrice] = useState(false);
  const [selected, setSelected] = useState<BookingListItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BookingListItem | null>(null);
  const [cancelTarget, setCancelTarget] = useState<BookingListItem | null>(null);
  const [cancelReason, setCancelReason] = useState('CHANGE_OF_PLANS');
  const [cancelNote, setCancelNote] = useState('');
  const [cancelRefund, setCancelRefund] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelCutoff, setCancelCutoff] = useState(24);
  const [decidingId, setDecidingId] = useState('');
  const [decisionBooking, setDecisionBooking] = useState<BookingListItem | null>(null);
  const [decisionKind, setDecisionKind] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [decisionRequest, setDecisionRequest] = useState<OpenCancellation | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [decisionRefund, setDecisionRefund] = useState('');
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionError, setDecisionError] = useState('');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [machineId, setMachineId] = useState('');
  const [startAt, setStartAt] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [paidBookingIds, setPaidBookingIds] = useState<string[]>([]);
  const [detail, setDetail] = useState<BookingListItem | null>(null);
  const [packageNames, setPackageNames] = useState<Record<string, string>>({});

  useEffect(() => {
    void dispatch(fetchMachines());
  }, [dispatch]);

  useEffect(() => {
    void listPackageTemplates()
      .then((templates) => setPackageNames(Object.fromEntries(templates.map((item) => [item.code, item.name]))))
      .catch(() => setPackageNames({}));
  }, []);

  useEffect(() => {
    if (portal === 'admin') void dispatch(fetchUsers());
  }, [dispatch, portal]);

  const bookingScope = portal === 'admin' ? undefined : user?.id;

  const refreshUntilSettled = useCallback(async (bookingId: string) => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const latest = await dispatch(fetchBookings(bookingScope)).unwrap();
      const current = latest.find((booking) => booking.id === bookingId);
      if (!current || current.status !== 'PENDING_PAYMENT' || current.paymentStatus === 'COMPLETED') return;
    }
  }, [bookingScope, dispatch]);

  useEffect(() => {
    void dispatch(fetchBookings(bookingScope));
  }, [bookingScope, dispatch]);

  useEffect(() => {
    if (portal !== 'customer') return;
    api<ApiSuccess<{ cancellationCutoffHours?: number }>>('/api/catalog/booking-rules')
      .then((body) => {
        if (typeof body.data.cancellationCutoffHours === 'number') setCancelCutoff(body.data.cancellationCutoffHours);
      })
      .catch(() => undefined);
  }, [portal]);

  const syncedBookingIds = useRef(new Set<string>());
  const pageAlive = useRef(true);
  useEffect(() => () => {
    pageAlive.current = false;
  }, []);

  useEffect(() => {
    if (listStatus !== 'succeeded') return;
    const pending = visibleBookings.filter((booking) => (
      booking.status === 'PENDING_PAYMENT'
      && booking.paymentStatus !== 'COMPLETED'
      && !syncedBookingIds.current.has(booking.id)
    ));
    if (pending.length === 0) return;
    void (async () => {
      for (const booking of pending) {
        syncedBookingIds.current.add(booking.id);
        try {
          const result = await dispatch(syncPaidBooking(booking.id)).unwrap();
          if (!pageAlive.current || !result.alreadyPaid) continue;
          setPaidBookingIds((current) => current.includes(booking.id) ? current : [...current, booking.id]);
          await refreshUntilSettled(booking.id);
        } catch {
          // Leave the id recorded so a failed lookup does not retry on every render. Pay now stays available.
        }
      }
    })();
  }, [dispatch, listStatus, refreshUntilSettled, visibleBookings]);

  const confirmingKey = visibleBookings
    .filter((booking) => booking.status === 'PENDING_PAYMENT' && (booking.paymentStatus === 'COMPLETED' || paidBookingIds.includes(booking.id)))
    .map((booking) => booking.id)
    .sort()
    .join(',');

  useEffect(() => {
    if (!confirmingKey) return;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (attempts > 12) {
        clearInterval(timer);
        return;
      }
      void dispatch(fetchBookings(bookingScope));
    }, 2000);
    return () => clearInterval(timer);
  }, [bookingScope, confirmingKey, dispatch]);

  const filtered = useMemo(() => {
    const playerTerm = playerFilter.trim().toLowerCase();
    const machineTerm = machineFilter.trim().toLowerCase();
    const addonTerm = addonFilter.trim().toLowerCase();
    return visibleBookings.filter((booking) => {
      if (statusFilter !== 'ALL' && booking.status !== statusFilter) return false;
      const day = booking.startAt.slice(0, 10);
      if (fromDate && day < fromDate) return false;
      if (toDate && day > toDate) return false;
      if (addonTerm && !(booking.addons ?? []).some((line) => line.name.toLowerCase().includes(addonTerm))) return false;
      if (machineTerm) {
        const machineName = bookingLabel(booking, machines, packageNames);
        if (!machineName.toLowerCase().includes(machineTerm) && !(booking.packageCode ?? '').toLowerCase().includes(machineTerm)) return false;
      }
      if (portal === 'admin' && playerTerm) {
        const match = users.find((candidate) => candidate.id === booking.userId);
        const haystack = `${match?.displayName ?? ''} ${match?.phone ?? ''} ${match?.email ?? ''}`.toLowerCase();
        if (!haystack.includes(playerTerm)) return false;
      }
      return true;
    });
  }, [visibleBookings, statusFilter, machineFilter, playerFilter, addonFilter, fromDate, toDate, machines, portal, users, packageNames]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  function openCreate() {
    setSelected(null);
    setCustomerId(users[0]?.id ?? '');
    setMachineId(availableMachines[0]?.id ?? '');
    setStartAt('');
    setDurationMinutes(60);
    setDialogMode('create');
  }

  function openEdit(booking: BookingListItem) {
    if (!booking.machineId) return;
    setAcceptHigherPrice(false);
    setSelected(booking);
    setCustomerId(booking.userId);
    setMachineId(booking.machineId);
    setStartAt(toLocalInput(booking.startAt));
    setDurationMinutes(booking.durationMinutes);
    setDialogMode('edit');
  }

  function closeDialog() {
    setDialogMode('closed');
    setSelected(null);
    setAcceptHigherPrice(false);
  }

  async function saveBooking(event: FormEvent) {
    event.preventDefault();
    if (!user || !machineId) return;
    if (dialogMode === 'create' && !canAdd) return;
    if (dialogMode === 'edit' && !canEdit) return;
    const startIso = new Date(startAt).toISOString();
    try {
      if (dialogMode === 'create') {
        await dispatch(createBooking({
          machineId,
          startAt: startIso,
          durationMinutes,
          ...(user.email ? { customerEmail: user.email } : {}),
          ...(portal === 'admin' && customerId ? { userId: customerId } : {}),
        })).unwrap();
        setSuccessMessage('Booking created successfully.');
      } else if (selected) {
        await dispatch(updateBooking({
          id: selected.id,
          machineId,
          startAt: startIso,
          durationMinutes,
          confirmPrice: acceptHigherPrice,
        })).unwrap();
        setSuccessMessage('Booking updated successfully.');
      }
      setAcceptHigherPrice(false);
      closeDialog();
      await dispatch(fetchBookings(portal === 'admin' ? undefined : user.id));
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'PRICE_INCREASE') {
        setAcceptHigherPrice(true);
      }
    }
  }

  function clearDecision() {
    setDecisionBooking(null);
    setDecisionKind(null);
    setDecisionRequest(null);
    setDecisionError('');
  }

  function closeDecision() {
    if (decisionBusy) return;
    clearDecision();
  }

  async function openDecision(booking: BookingListItem, decision: 'APPROVE' | 'REJECT') {
    setDecisionBooking(booking);
    setDecisionKind(decision);
    setDecisionRequest(null);
    setDecisionNote('');
    setDecisionRefund('');
    setDecisionError('');
    setDecidingId(booking.id);
    try {
      const history = await api<ApiSuccess<OpenCancellation[]>>(`/api/booking/bookings/${booking.id}/cancellations`);
      const open = history.data.find((row) => row.status === 'REQUESTED');
      if (!open) {
        setDecisionError('That cancellation request was not found');
        return;
      }
      setDecisionRequest(open);
      if (decision === 'APPROVE') setDecisionRefund(rupeeField(open.refundCents));
    } catch (error) {
      setDecisionError(error instanceof Error ? error.message : 'The cancellation request could not be loaded');
    } finally {
      setDecidingId('');
    }
  }

  async function confirmDecision() {
    if (!decisionBooking?.cancellationId || !decisionKind || !decisionRequest) return;
    const body: { decision: 'APPROVE' | 'REJECT'; note?: string; refundCents?: number } = { decision: decisionKind };
    if (decisionNote.trim()) body.note = decisionNote.trim();
    if (decisionKind === 'APPROVE') {
      const rupees = Number(decisionRefund);
      if (!Number.isFinite(rupees) || rupees < 0) {
        setDecisionError('Enter the refund amount in rupees.');
        return;
      }
      body.refundCents = Math.round(rupees * 100);
    }
    setDecisionBusy(true);
    setDecisionError('');
    try {
      const result = await api<ApiSuccess<{ message: string }>>(
        `/api/booking/bookings/${decisionBooking.id}/cancellations/${decisionBooking.cancellationId}/decide`,
        { method: 'POST', body: JSON.stringify(body) },
      );
      setSuccessMessage(result.data.message);
      setDecisionBusy(false);
      clearDecision();
      await dispatch(fetchBookings(bookingScope));
    } catch (error) {
      setDecisionError(error instanceof Error ? error.message : 'The cancellation could not be updated');
      setDecisionBusy(false);
    }
  }

  function openCancel(booking: BookingListItem) {
    setCancelTarget(booking);
    setCancelReason('CHANGE_OF_PLANS');
    setCancelNote('');
    setCancelRefund('');
    setCancelError('');
  }

  async function confirmCancel() {
    if (!cancelTarget) return;
    const body: { reasonCode: string; note?: string; refundCents?: number } = { reasonCode: cancelReason };
    if (cancelNote.trim()) body.note = cancelNote.trim();
    if (portal === 'admin' && cancelTarget.status === 'CONFIRMED' && cancelRefund.trim()) {
      const rupees = Number(cancelRefund);
      if (!Number.isFinite(rupees) || rupees < 0) {
        setCancelError('Enter a refund amount in rupees.');
        return;
      }
      body.refundCents = Math.round(rupees * 100);
    }
    setCancelBusy(true);
    setCancelError('');
    try {
      const result = await api<ApiSuccess<{ message: string }>>(`/api/booking/bookings/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setSuccessMessage(result.data.message);
      setCancelTarget(null);
      await dispatch(fetchBookings(bookingScope));
    } catch (error) {
      setCancelError(error instanceof Error ? error.message : 'Cancellation failed');
    } finally {
      setCancelBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const confirmed = deleteTarget.status === 'CONFIRMED';
    try {
      await dispatch(deleteBooking(deleteTarget.id)).unwrap();
      setDeleteTarget(null);
      setSuccessMessage(confirmed ? 'Booking cancelled successfully.' : 'Booking deleted successfully.');
    } catch {
      // mutationError is shown below the table
    }
  }

  async function pay(bookingId: string) {
    try {
      const order = await dispatch(createCheckoutOrder(bookingId)).unwrap();
      if (order.alreadyPaid) {
        setPaidBookingIds((current) => current.includes(bookingId) ? current : [...current, bookingId]);
        await refreshUntilSettled(bookingId);
        return;
      }
      if (order.provider === 'SIMULATED') {
        await dispatch(simulateCheckout({ bookingId, outcome: 'SUCCEED' })).unwrap();
      } else {
        const paid = await openRazorpayCheckout({
          keyId: order.keyId,
          amountCents: order.amountCents,
          currency: order.currency,
          orderId: order.orderId,
        });
        await dispatch(confirmRazorpayCheckout({
          bookingId,
          orderId: paid.razorpay_order_id,
          paymentId: paid.razorpay_payment_id,
          signature: paid.razorpay_signature,
        })).unwrap();
      }
      await refreshUntilSettled(bookingId);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.toLowerCase().includes('already completed')) {
        await refreshUntilSettled(bookingId);
      }
    }
  }

  function paymentCaptured(booking: BookingListItem) {
    return booking.paymentStatus === 'COMPLETED' || paidBookingIds.includes(booking.id);
  }

  const openRequests = portal === 'admin'
    ? bookings.filter((booking) => booking.cancellationStatus === 'REQUESTED')
    : [];
  const cellClass = dense ? `${tdClass} !py-2` : tdClass;
  const loading = listStatus === 'loading' || listStatus === 'idle';
  const columnCount = portal === 'admin' ? 7 : 5;

  return (
    <>
      <PageTitle
        eyebrow={portal === 'admin' ? 'OPERATIONS' : 'BOOKINGS'}
        title={portal === 'admin' ? 'Bookings' : 'My bookings'}
        action={canAdd ? (
          <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={openCreate}>
            + New
          </button>
        ) : undefined}
      />

      <FilterBar>
        <div className={`grid gap-4 ${portal === 'admin' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
          {portal === 'admin' && (
            <FilterTextInput label="User" value={playerFilter} onChange={(value) => { setPlayerFilter(value); setPage(1); }} placeholder="Filter name or mobile…" />
          )}
          <FilterTextInput label="Package / machine" value={machineFilter} onChange={(value) => { setMachineFilter(value); setPage(1); }} placeholder="Filter package or machine…" />
          <FilterSelect label="Status" value={statusFilter} onChange={(value) => { setStatusFilter(value); setPage(1); }} options={statusOptions} />
          {portal === 'admin' && (
            <>
              <FilterTextInput label="Add-on" value={addonFilter} onChange={(value) => { setAddonFilter(value); setPage(1); }} placeholder="Filter add-on…" />
              <label className="grid gap-1 text-xs text-mist">From
                <input className="rounded-xl border border-line bg-void px-3 py-2 text-sm text-ink" type="date" value={fromDate} onChange={(event) => { setFromDate(event.target.value); setPage(1); }} />
              </label>
              <label className="grid gap-1 text-xs text-mist">To
                <input className="rounded-xl border border-line bg-void px-3 py-2 text-sm text-ink" type="date" value={toDate} onChange={(event) => { setToDate(event.target.value); setPage(1); }} />
              </label>
            </>
          )}
        </div>
      </FilterBar>

      {successMessage && (
        <ResourceMessage kind="success">
          {successMessage}
          <button type="button" className={`${textButtonClass} ml-2`} onClick={() => setSuccessMessage(null)}>Dismiss</button>
        </ResourceMessage>
      )}
      {payError && <div className={`${errorClass} mb-4`} role="alert">{payError}</div>}
      {cancelError && cancelTarget === null && <div className={`${errorClass} mb-4`} role="alert">{cancelError}</div>}

      {listStatus === 'failed' && (
        <ResourceMessage kind="error">
          {listError}{' '}
          <button type="button" className={textButtonClass} onClick={() => void dispatch(fetchBookings(portal === 'admin' ? undefined : user?.id))}>Retry</button>
        </ResourceMessage>
      )}

      {deleteTarget && mutationError && (
        <div className={`${errorClass} mb-4`} role="alert">{mutationError}</div>
      )}

      {loading && <ResourceMessage kind="loading">Loading bookings…</ResourceMessage>}

      {portal === 'admin' && openRequests.length > 0 && (
        <section className="mb-5 grid gap-3">
          <h2 className="m-0 text-lg font-semibold">Cancellation requests</h2>
          {openRequests.map((booking) => (
            <article key={booking.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line p-4">
              <div>
                <p className="m-0 font-semibold">{userName(booking.userId, users)} · {bookingLabel(booking, machines, packageNames)}</p>
                <p className="m-0 mt-1 text-sm text-muted">
                  {new Date(booking.startAt).toLocaleString()} · {booking.cancellationReason ?? 'Cancellation requested'}
                  {booking.cancellationRefundCents != null ? ` · Refund ${formatMoney(booking.cancellationRefundCents, booking.cancellationCurrency || booking.currency)}` : ''}
                </p>
              </div>
              {canDelete && (
                <div className="flex gap-3">
                  <button type="button" className={textButtonClass} disabled={decidingId === booking.id} onClick={() => void openDecision(booking, 'APPROVE')}>Approve</button>
                  <button type="button" className={textButtonClass} disabled={decidingId === booking.id} onClick={() => void openDecision(booking, 'REJECT')}>Reject</button>
                </div>
              )}
            </article>
          ))}
        </section>
      )}

      {listStatus === 'succeeded' && (
        <section className={tableWrapClass}>
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Actions</th>
                {portal === 'admin' && <th className={thClass}>User name</th>}
                {portal === 'admin' && <th className={thClass}>Mobile number</th>}
                <th className={thClass}>Bill no</th>
                <th className={thClass}>Booking date and time</th>
                <th className={thClass}>Package / machine</th>
                <th className={thClass}>Status</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 && (
                <tr>
                  <td className={tdClass} colSpan={columnCount}>No bookings found.</td>
                </tr>
              )}
              {pageRows.map((booking) => {
                const captured = paymentCaptured(booking);
                const editable = canEdit && !captured && Boolean(booking.machineId) && (booking.status === 'PENDING_PAYMENT' || booking.status === 'PAYMENT_FAILED');
                const removable = canDelete && !captured && booking.status !== 'CANCELLED';
                return (
                  <tr key={booking.id} className="hover:bg-white/2">
                    <td className={cellClass}>
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        <button type="button" className={textButtonClass} onClick={() => setDetail(booking)}>Details</button>
                        {portal === 'admin' && booking.cancellationStatus === 'REQUESTED' && canDelete && (
                          <>
                            <button type="button" className={textButtonClass} disabled={decidingId === booking.id} onClick={() => void openDecision(booking, 'APPROVE')}>Approve</button>
                            <button type="button" className={textButtonClass} disabled={decidingId === booking.id} onClick={() => void openDecision(booking, 'REJECT')}>Reject</button>
                          </>
                        )}
                        {canPolicyCancel(booking, portal === 'admin', cancelCutoff) && canDelete && (
                          <button type="button" className={textButtonClass} onClick={() => openCancel(booking)}>Cancel</button>
                        )}
                        {editable && <button type="button" className={textButtonClass} onClick={() => openEdit(booking)}>Edit</button>}
                        {removable && <button type="button" className={textButtonClass} onClick={() => setDeleteTarget(booking)}>Delete</button>}
                      </div>
                    </td>
                    {portal === 'admin' && <td className={cellClass}>{userName(booking.userId, users)}</td>}
                    {portal === 'admin' && <td className={`${cellClass} whitespace-nowrap`}>{userPhone(booking.userId, users)}</td>}
                    <td className={`${cellClass} whitespace-nowrap`}>{booking.billNumber || booking.bookingNumber || '—'}</td>
                    <td className={`${cellClass} whitespace-nowrap`}>{formatBookingWhen(booking.startAt)}</td>
                    <td className={cellClass}>{bookingLabel(booking, machines, packageNames)}</td>
                    <td className={cellClass}>
                      <div className="flex items-center gap-3">
                        <b className={statusPillClass}>{booking.status.replaceAll('_', ' ')}</b>
                        {booking.cancellationStatus === 'REQUESTED' && <span className="text-sm text-mint">Cancellation requested</span>}
                        {booking.cancellationStatus === 'REJECTED' && <span className="text-sm text-muted">Cancellation rejected</span>}
                        {booking.status === 'PENDING_PAYMENT' && captured && (
                          <span className="text-sm text-mint">Payment received</span>
                        )}
                        {booking.status === 'PENDING_PAYMENT' && !captured && (
                          <button
                            className={primaryButtonClass('w-auto whitespace-nowrap px-3 py-1.5 text-[13px]')}
                            disabled={payingBookingId === booking.id}
                            onClick={() => void pay(booking.id)}
                          >
                            {payingBookingId === booking.id ? 'Starting checkout…' : 'Pay now'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <TableFooter
            dense={dense}
            onDenseChange={setDense}
            pageSize={pageSize}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            totalRecords={filtered.length}
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </section>
      )}

      <Modal
        open={detail !== null}
        wide
        title={detail ? bookingLabel(detail, machines, packageNames) : 'Booking'}
        subtitle={detail && portal === 'admin' ? userName(detail.userId, users) : undefined}
        onClose={() => setDetail(null)}
        footer={<button type="button" className={secondaryButtonClass()} onClick={() => setDetail(null)}>Close</button>}
      >
        {detail && (
          <AdminBookingDetail
            booking={detail}
            canDecide={canDelete}
            canComplete={portal === 'admin'}
            onChanged={() => { void dispatch(fetchBookings(bookingScope)); }}
            onCompleted={() => {
              setDetail((current) => current ? { ...current, status: 'COMPLETED' } : current);
              void dispatch(fetchBookings(bookingScope));
            }}
          />
        )}
      </Modal>

      <Modal
        open={dialogMode !== 'closed'}
        title={dialogMode === 'create' ? 'New booking' : 'Edit booking'}
        subtitle={dialogMode === 'edit' ? selected?.id : undefined}
        onClose={closeDialog}
        footer={(
          <>
            <button type="button" className={secondaryButtonClass()} onClick={closeDialog}>Cancel</button>
            <button type="submit" form="booking-form" className={primaryButtonClass('w-auto min-w-[88px]')} disabled={mutationStatus === 'loading' || !machineId}>
              {mutationStatus === 'loading' ? 'Saving…' : acceptHigherPrice ? 'Save the higher price' : 'Save'}
            </button>
          </>
        )}
      >
        <form id="booking-form" className="grid gap-4" onSubmit={(event) => void saveBooking(event)}>
          {portal === 'admin' && dialogMode === 'create' && (
            <label className={fieldClass}>
              Player *
              <Select value={customerId} onChange={(event) => setCustomerId(event.target.value)} required>
                <option value="">Select a player</option>
                {users.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>{candidate.displayName} ({candidate.email || candidate.phone || 'no email'})</option>
                ))}
              </Select>
            </label>
          )}
          <label className={fieldClass}>
            Arcade machine *
            <Select value={machineId} onChange={(event) => setMachineId(event.target.value)} required>
              <option value="">Select a machine</option>
              {machines.map((machine) => (
                <option key={machine.id} value={machine.id} disabled={dialogMode === 'create' && machine.status !== 'ACTIVE'}>
                  {machine.name}
                </option>
              ))}
            </Select>
          </label>
          {machinesStatus === 'loading' && <ResourceMessage kind="loading">Loading available machines…</ResourceMessage>}
          {machinesStatus === 'succeeded' && availableMachines.length === 0 && dialogMode === 'create' && (
            <ResourceMessage kind="empty">No active machines are available.</ResourceMessage>
          )}
          <label className={fieldClass}>
            Start time *
            <input className={inputClass} type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} required />
          </label>
          <label className={fieldClass}>
            Duration in minutes *
            <input className={inputClass} type="number" min={15} max={480} step={15} value={durationMinutes} onChange={(event) => setDurationMinutes(event.target.valueAsNumber)} required />
          </label>
          <p className={noteClass}>The final amount is calculated from Catalog pricing. A higher price is saved only after you confirm it. A confirmed booking is cancelled instead of removed.</p>
          {acceptHigherPrice && <p className="text-sm text-amber-200">This change costs more. Save the higher price only if the customer agrees.</p>}
          {mutationError && <div className={errorClass} role="alert">{mutationError}</div>}
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget?.status === 'CONFIRMED' ? 'Cancel booking?' : 'Delete booking?'}
        message={deleteTarget?.status === 'CONFIRMED'
          ? 'This confirmed booking will be cancelled.'
          : 'Are you sure you want to delete this record?'}
        confirmLabel="Confirm"
        loading={mutationStatus === 'loading'}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
      <Modal
        open={cancelTarget !== null}
        title="Cancel booking?"
        subtitle={cancelTarget ? bookingLabel(cancelTarget, machines, packageNames) : undefined}
        onClose={() => { if (!cancelBusy) setCancelTarget(null); }}
        footer={(
          <>
            <button type="button" className={secondaryButtonClass()} disabled={cancelBusy} onClick={() => setCancelTarget(null)}>Close</button>
            <button type="button" className={primaryButtonClass()} disabled={cancelBusy} onClick={() => void confirmCancel()}>
              {cancelBusy ? 'Cancelling…' : 'Confirm cancel'}
            </button>
          </>
        )}
      >
        <div className="grid gap-3">
          <label className={fieldClass}>
            Reason
            <select className={inputClass} value={cancelReason} onChange={(event) => setCancelReason(event.target.value)}>
              <option value="CHANGE_OF_PLANS">Change of plans</option>
              <option value="BOOKED_BY_MISTAKE">Booked by mistake</option>
              <option value="FOUND_ANOTHER_TIME">Found another time</option>
              <option value="OTHER">Other</option>
            </select>
          </label>
          <label className={fieldClass}>
            Note
            <textarea className={inputClass} rows={3} maxLength={500} value={cancelNote} onChange={(event) => setCancelNote(event.target.value)} />
          </label>
          {portal === 'admin' && cancelTarget?.status === 'CONFIRMED' && (
            <label className={fieldClass}>
              Refund amount (rupees)
              <input className={inputClass} inputMode="decimal" value={cancelRefund} placeholder="Leave blank to use the policy" onChange={(event) => setCancelRefund(event.target.value)} />
            </label>
          )}
          <p className={noteClass}>Inside the window the visit is cancelled and any refund stays pending. After the window, a blank refund records nothing owed. Razorpay is not called.</p>
          {cancelError && <div className={errorClass} role="alert">{cancelError}</div>}
        </div>
      </Modal>
      <Modal
        open={decisionBooking !== null}
        title={decisionKind === 'REJECT' ? 'Reject cancellation?' : 'Approve cancellation?'}
        subtitle={decisionBooking ? `${userName(decisionBooking.userId, users)} · ${bookingLabel(decisionBooking, machines, packageNames)}` : undefined}
        onClose={closeDecision}
        footer={(
          <>
            <button type="button" className={secondaryButtonClass()} disabled={decisionBusy} onClick={closeDecision}>Close</button>
            <button type="button" className={primaryButtonClass()} disabled={decisionBusy || !decisionRequest} onClick={() => void confirmDecision()}>
              {decisionBusy ? 'Saving…' : decisionKind === 'REJECT' ? 'Confirm rejection' : 'Confirm approval'}
            </button>
          </>
        )}
      >
        {decisionBooking && (
          <div className="grid gap-3">
            <p className="m-0 text-sm">
              {new Date(decisionBooking.startAt).toLocaleString()} · {decisionBooking.durationMinutes} min · {formatMoney(decisionBooking.amountCents, decisionBooking.currency)}
            </p>
            {decisionRequest && (
              <div className="grid gap-1 text-sm">
                <p className="m-0">Reason: {decisionRequest.reason}</p>
                {decisionRequest.note && <p className="m-0">Customer note: {decisionRequest.note}</p>}
                <p className="m-0">
                  Window {decisionRequest.cutoffHours}h · {decisionRequest.mode === 'APPROVAL' ? 'Staff approval' : 'Automatic'} · Fee {decisionRequest.feePercent}% ({formatMoney(decisionRequest.feeCents, decisionRequest.currency)})
                </p>
                <p className="m-0">Policy refund: {formatMoney(decisionRequest.refundCents, decisionRequest.currency)}. This stays pending. Razorpay is not called.</p>
              </div>
            )}
            <label className={fieldClass}>
              Decision note
              <textarea className={inputClass} rows={3} maxLength={500} value={decisionNote} onChange={(event) => setDecisionNote(event.target.value)} placeholder="Optional note for this decision" />
            </label>
            {decisionKind === 'APPROVE' && (
              <label className={fieldClass}>
                Refund amount (rupees)
                <input className={inputClass} inputMode="decimal" value={decisionRefund} onChange={(event) => setDecisionRefund(event.target.value)} />
              </label>
            )}
            {decisionKind === 'REJECT' && <p className={noteClass}>Rejecting keeps the visit booked and does not create a refund.</p>}
            {decisionError && <div className={errorClass} role="alert">{decisionError}</div>}
          </div>
        )}
      </Modal>
    </>
  );
}

type OpenCancellation = {
  id: string;
  status: string;
  reason: string;
  note: string | null;
  cutoffHours: number;
  mode: string;
  feePercent: number;
  feeCents: number;
  refundCents: number;
  currency: string;
};

function rupeeField(cents: number) {
  const rupees = cents / 100;
  return Number.isInteger(rupees) ? String(rupees) : rupees.toFixed(2);
}

function slotHasPassed(startAt: string) {
  const start = Date.parse(startAt);
  return Number.isFinite(start) && start <= Date.now();
}

function canPolicyCancel(booking: BookingListItem, staff: boolean, cutoffHours: number) {
  if (!['PENDING_PAYMENT', 'PAYMENT_FAILED', 'CONFIRMED'].includes(booking.status)) return false;
  if (slotHasPassed(booking.startAt)) return false;
  if (booking.cancellationStatus === 'REQUESTED') return false;
  if (booking.cancellationStatus === 'REJECTED' && !staff) return false;
  if (booking.status !== 'CONFIRMED' || staff) return true;
  const start = Date.parse(booking.startAt);
  return Number.isFinite(start) && start - Date.now() >= cutoffHours * 3_600_000;
}

function bookingLabel(booking: BookingListItem, machines: { id: string; name: string }[], packageNames: Record<string, string> = {}): string {
  if (booking.packageCode) return packageNames[booking.packageCode] ?? booking.packageCode;
  if (!booking.machineId) return 'Party';
  return machines.find((machine) => machine.id === booking.machineId)?.name ?? booking.machineId;
}

function userName(userId: string, users: { id: string; displayName: string }[]): string {
  return users.find((candidate) => candidate.id === userId)?.displayName ?? userId;
}

function userPhone(userId: string, users: { id: string; phone?: string | null }[]): string {
  return users.find((candidate) => candidate.id === userId)?.phone || '—';
}

function formatBookingWhen(value: string) {
  return new Date(value).toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatMoney(amountCents: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amountCents / 100);
  } catch {
    return `${currency} ${(amountCents / 100).toFixed(2)}`;
  }
}

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
