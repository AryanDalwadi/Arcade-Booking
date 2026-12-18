import { useEffect, useState } from 'react';
import { FilterBar, FilterField, FilterSelect, FilterTextInput } from '../components/FilterBar';
import { TableFooter } from '../components/TableFooter';
import {
  PageTitle,
  ResourceMessage,
  inputClass,
  noteClass,
  statusPillClass,
  tableClass,
  tableWrapClass,
  tdClass,
  textButtonClass,
  thClass,
} from '../components/ui';
import { fetchDeliveries } from '../features/paymentsSlice';
import { useAppDispatch, useAppSelector } from '../store';

const STATUS_OPTIONS = [
  { value: 'ALL', label: 'All statuses' },
  { value: 'SENT', label: 'Sent' },
  { value: 'FAILED', label: 'Failed' },
  { value: 'RECORDED', label: 'Recorded' },
];

export function NotificationsPage() {
  const dispatch = useAppDispatch();
  const { deliveries, deliveriesTotal, deliveriesStatus, deliveriesError } = useAppSelector((state) => state.payments);
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [dense, setDense] = useState(false);
  const [pageSize, setPageSize] = useState(15);
  const [page, setPage] = useState(1);

  const dateOrderInvalid = Boolean(from && to && from > to);
  const totalPages = Math.max(1, Math.ceil(deliveriesTotal / pageSize));
  const currentPage = Math.min(page, totalPages);

  useEffect(() => {
    if (dateOrderInvalid) return;
    void dispatch(fetchDeliveries({ email, status, from, to, page, pageSize }));
  }, [dispatch, email, status, from, to, page, pageSize, dateOrderInvalid]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const cellClass = dense ? `${tdClass} !py-2` : tdClass;

  return (
    <>
      <PageTitle eyebrow="NOTIFICATIONS" title="Email deliveries" />
      <p className={`${noteClass} mb-5`}>Emails recorded for bookings, payments, cancellations, and rewards.</p>
      <FilterBar>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <FilterField label="From">
            <input className={inputClass} type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} />
          </FilterField>
          <FilterField label="To">
            <input className={inputClass} type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} />
          </FilterField>
          <FilterTextInput label="Email" value={email} onChange={(value) => { setEmail(value); setPage(1); }} placeholder="Search email…" />
          <FilterSelect label="Status" value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={STATUS_OPTIONS} />
        </div>
      </FilterBar>
      {dateOrderInvalid && <ResourceMessage kind="error">The from date must be on or before the to date.</ResourceMessage>}
      {deliveriesStatus === 'loading' && deliveries.length === 0 && (
        <ResourceMessage kind="loading">Loading deliveries…</ResourceMessage>
      )}
      {deliveriesStatus === 'failed' && (
        <ResourceMessage kind="error">
          {deliveriesError} <button className={textButtonClass} onClick={() => void dispatch(fetchDeliveries({ email, status, from, to, page, pageSize }))}>Retry</button>
        </ResourceMessage>
      )}
      {deliveriesStatus === 'succeeded' && !dateOrderInvalid && (
        <section className={tableWrapClass}>
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Sr. no.</th>
                <th className={thClass}>When</th>
                <th className={thClass}>Event</th>
                <th className={thClass}>Email</th>
                <th className={thClass}>Status</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.length === 0 && (
                <tr>
                  <td className={cellClass} colSpan={5}>No email deliveries match these filters.</td>
                </tr>
              )}
              {deliveries.map((row, index) => (
                <tr key={row.id} className="hover:bg-white/2">
                  <td className={cellClass}>{(currentPage - 1) * pageSize + index + 1}</td>
                  <td className={cellClass}>{row.createdAt ? new Date(row.createdAt).toLocaleString() : '—'}</td>
                  <td className={cellClass}>{row.eventType}</td>
                  <td className={cellClass}>{row.recipient}</td>
                  <td className={cellClass}><b className={statusPillClass}>{row.status}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
          <TableFooter
            dense={dense}
            onDenseChange={setDense}
            pageSize={pageSize}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            totalRecords={deliveriesTotal}
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </section>
      )}
    </>
  );
}
