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
  media?: Array<{ kind: 'image' | 'video' | 'file'; url: string }>;
};

type Summary = { count: number; average: number | null };

export function PublicReviews(props: { venueId?: string; packageCode?: string; machineId?: string }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [venues, setVenues] = useState<Record<string, string>>({});
  const [index, setIndex] = useState(0);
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
      setIndex(0);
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
  const review = reviews[Math.min(index, Math.max(reviews.length - 1, 0))];
  if (!review) return null;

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
      <article className="mt-4">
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
        {(review.media ?? []).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-3">
            {(review.media ?? []).map((item) => (
              item.kind === 'image' ? <img key={item.url} src={item.url} alt="" className="h-28 w-28 rounded-2xl object-cover" />
                : item.kind === 'video' ? <video key={item.url} src={item.url} controls className="h-40 max-w-full rounded-2xl" />
                  : <a key={item.url} href={item.url} className="text-mint underline">Open PDF</a>
            ))}
          </div>
        )}
      </article>
      {reviews.length > 1 && (
        <div className="mt-4 flex items-center justify-between">
          <button type="button" aria-label="Previous review" disabled={index === 0} onClick={() => setIndex((current) => current - 1)} className="grid h-10 w-10 place-items-center rounded-full border border-line text-lg disabled:opacity-30">‹</button>
          <p className="text-sm text-muted">{index + 1} / {reviews.length}</p>
          <button type="button" aria-label="Next review" disabled={index >= reviews.length - 1} onClick={() => setIndex((current) => current + 1)} className="grid h-10 w-10 place-items-center rounded-full border border-line text-lg disabled:opacity-30">›</button>
        </div>
      )}
    </section>
  );
}
