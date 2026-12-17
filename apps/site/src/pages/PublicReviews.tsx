import { useEffect, useState } from 'react';
import { api } from '../api';
import { StarRow } from './Stars';

type PublicReview = {
  id: string;
  rating: number;
  body: string | null;
  displayName: string;
  createdAt: string;
  venueId: string | null;
  packageCode: string | null;
};

type Summary = { count: number; average: number | null };

export function PublicReviews(props: { venueId?: string; packageCode?: string; machineId?: string }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [venues, setVenues] = useState<Record<string, string>>({});
  const target = props.venueId
    ? `venueId=${encodeURIComponent(props.venueId)}`
    : props.packageCode
      ? `packageCode=${encodeURIComponent(props.packageCode)}`
      : props.machineId
        ? `machineId=${encodeURIComponent(props.machineId)}`
        : '';

  useEffect(() => {
    if (!target) return;
    let live = true;
    Promise.all([
      api<Summary>(`/api/booking/reviews/summary?${target}`),
      api<PublicReview[]>(`/api/booking/reviews?${target}`),
      props.packageCode
        ? api<Array<{ id: string; name: string }>>('/api/catalog/venues').catch(() => [])
        : Promise.resolve([]),
    ]).then(([nextSummary, nextReviews, nextVenues]) => {
      if (!live) return;
      setSummary(nextSummary);
      setReviews(nextReviews);
      setVenues(Object.fromEntries(nextVenues.map((venue) => [venue.id, venue.name])));
    }).catch(() => {
      if (live) {
        setSummary({ count: 0, average: null });
        setReviews([]);
      }
    });
    return () => { live = false; };
  }, [target, props.packageCode]);

  if (!summary || summary.count === 0) return null;

  return (
    <section className="mt-8 rounded-3xl border border-line bg-panel p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-2xl">Reviews</h2>
        <p className="text-sm">
          <StarRow value={summary.average ?? 0} />
          <span className="ml-2 text-mint">{summary.average}</span>
          <span className="ml-2 text-muted">{summary.count} {summary.count === 1 ? 'review' : 'reviews'}</span>
        </p>
      </div>
      <ul className="mt-4 divide-y divide-line">
        {reviews.map((review) => (
          <li key={review.id} className="py-4 first:pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">{review.displayName}</p>
              <p className="text-xs text-muted">{new Date(review.createdAt).toLocaleDateString()}</p>
            </div>
            <p className="mt-1" aria-label={`${review.rating} out of 5`}>
              <StarRow value={review.rating} />
            </p>
            {props.packageCode && review.venueId && venues[review.venueId] && (
              <p className="mt-1 text-xs text-muted">{venues[review.venueId]}</p>
            )}
            {review.body && <p className="mt-2 leading-6">{review.body}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
