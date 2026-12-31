import { useEffect, useState } from 'react';
import { api } from '../api';
import { FilterBar, FilterSelect, FilterTextInput } from '../components/FilterBar';
import { IconButton, PageTitle, ResourceMessage, actionGroupClass, tableClass, tableWrapClass, tdClass, thClass } from '../components/ui';
import { useMenuAccess } from '../features/menuAccess';

type Named = { id: string; name: string };
type PackageOption = { code: string; name: string };

const statusOptions = [
  { value: 'PENDING', label: 'Waiting for approval' },
  { value: 'APPROVED', label: 'Published' },
  { value: 'HIDDEN', label: 'Hidden' },
  { value: 'REJECTED', label: 'Rejected' },
];

type Review = {
  id: string;
  bookingId: string;
  rating: number;
  body: string | null;
  status: 'PENDING' | 'APPROVED' | 'HIDDEN' | 'REJECTED';
  venueId: string | null;
  machineId: string | null;
  packageCode: string | null;
  displayName: string;
  createdAt: string;
  moderationNote: string | null;
  media?: Array<{ kind: 'image' | 'video' | 'file'; url: string }>;
};

export function ReviewsPage() {
  const { canEdit } = useMenuAccess('/admin/reviews');
  const [reviews, setReviews] = useState<Review[]>([]);
  const [status, setStatus] = useState('PENDING');
  const [packageCode, setPackageCode] = useState('');
  const [venueId, setVenueId] = useState('');
  const [machineId, setMachineId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [venues, setVenues] = useState<Named[]>([]);
  const [machines, setMachines] = useState<Named[]>([]);
  const [packages, setPackages] = useState<PackageOption[]>([]);

  useEffect(() => {
    Promise.all([
      api<{ data: Named[] }>('/api/catalog/venues'),
      api<{ data: Named[] }>('/api/catalog/machines'),
      api<{ data: PackageOption[] }>('/api/catalog/package-templates'),
    ]).then(([venueBody, machineBody, packageBody]) => {
      setVenues(venueBody.data);
      setMachines(machineBody.data);
      setPackages(packageBody.data);
    }).catch((reason: Error) => setError(reason.message));
  }, []);

  function load() {
    setLoading(true);
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (packageCode.trim()) params.set('packageCode', packageCode.trim());
    if (venueId.trim()) params.set('venueId', venueId.trim());
    if (machineId.trim()) params.set('machineId', machineId.trim());
    api<{ data: Review[] }>(`/api/booking/admin/reviews?${params.toString()}`)
      .then((body) => setReviews(body.data))
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoading(false));
  }

  useEffect(load, [status, packageCode, venueId, machineId]);

  async function moderate(id: string, action: 'APPROVE' | 'HIDE' | 'REJECT') {
    setError('');
    if (action === 'REJECT' && !note.trim()) {
      setError('A rejection needs a note.');
      return;
    }
    try {
      await api(`/api/booking/admin/reviews/${id}/moderate`, {
        method: 'POST',
        body: JSON.stringify({ action, note: note.trim() || undefined }),
      });
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The review could not be updated');
    }
  }

  return (
    <div className="grid gap-3">
      <PageTitle eyebrow="Operations" title="Reviews" />
      <p className="m-0 text-sm leading-5 text-muted">
        A review appears on the website as soon as the customer sends it, after the booked time and the visit length have passed. Take off website removes a review that is already public. Show on website puts it back. Do not publish keeps it off and sends your note to the customer.
      </p>
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      <FilterBar>
        <FilterSelect label="Status" value={status} onChange={setStatus} wide options={[{ value: '', label: 'All' }, ...statusOptions]} />
        <FilterSelect label="Package" value={packageCode} onChange={setPackageCode} options={[{ value: '', label: 'All packages' }, ...packages.map((item) => ({ value: item.code, label: item.name }))]} />
        <FilterSelect label="Venue" value={venueId} onChange={setVenueId} options={[{ value: '', label: 'All venues' }, ...venues.map((item) => ({ value: item.id, label: item.name }))]} />
        <FilterSelect label="Machine" value={machineId} onChange={setMachineId} options={[{ value: '', label: 'All machines' }, ...machines.map((item) => ({ value: item.id, label: item.name }))]} />
        {canEdit && (
          <FilterTextInput label="Note for Do not publish" value={note} onChange={setNote} placeholder="Customer note…" wide />
        )}
      </FilterBar>
      {loading ? <p className="text-sm text-muted">Loading reviews…</p> : (
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Review</th>
                <th className={thClass}>Visit</th>
                <th className={thClass}>Status</th>
                {canEdit && <th className={thClass}> </th>}
              </tr>
            </thead>
            <tbody>
              {reviews.length === 0 && (
                <tr><td className={tdClass} colSpan={canEdit ? 4 : 3}>No reviews in this filter.</td></tr>
              )}
              {reviews.map((review) => (
                <tr key={review.id}>
                  <td className={tdClass}>
                    <p>{review.displayName}</p>
                    <p className="mt-1 tracking-wide text-warn" aria-label={`${review.rating} out of 5`}>
                      {'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}
                    </p>
                    {review.body && <p className="mt-2 max-w-md">{review.body}</p>}
                    {(review.media ?? []).length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(review.media ?? []).map((item) => (
                          item.kind === 'image' ? <img key={item.url} src={item.url} alt="" className="h-16 w-16 rounded object-cover" />
                            : <a key={item.url} href={item.url} className="text-mint underline" target="_blank" rel="noreferrer">{item.kind === 'video' ? 'Video' : 'PDF'}</a>
                        ))}
                      </div>
                    )}
                    <p className="mt-1 text-xs text-muted">{new Date(review.createdAt).toLocaleString()}</p>
                  </td>
                  <td className={tdClass}>
                    {review.packageCode && <p>{packages.find((item) => item.code === review.packageCode)?.name ?? review.packageCode}</p>}
                    {review.venueId && <p className="text-muted">{venues.find((item) => item.id === review.venueId)?.name ?? 'Venue'}</p>}
                    {review.machineId && <p className="text-muted">{machines.find((item) => item.id === review.machineId)?.name ?? 'Machine'}</p>}
                  </td>
                  <td className={tdClass}>{statusOptions.find((option) => option.value === review.status)?.label ?? review.status}</td>
                  {canEdit && (
                    <td className={tdClass}>
                      <div className={actionGroupClass}>
                        {review.status !== 'APPROVED' && (
                          <IconButton label="Show on website" icon="approve" onClick={() => void moderate(review.id, 'APPROVE')} />
                        )}
                        {review.status === 'APPROVED' && (
                          <IconButton label="Take off website" icon="archive" onClick={() => void moderate(review.id, 'HIDE')} />
                        )}
                        {review.status === 'PENDING' && (
                          <IconButton label="Do not publish" icon="reject" tone="danger" onClick={() => void moderate(review.id, 'REJECT')} />
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
