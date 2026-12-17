import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { StarRow } from './Stars';

const maxPhotos = 3;
const maxBytes = 5 * 1024 * 1024;
const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);

export type VisitReview = {
  id: string;
  bookingId: string;
  rating: number;
  body: string | null;
  status: 'PENDING' | 'APPROVED' | 'HIDDEN' | 'REJECTED';
  displayName: string;
  createdAt: string;
  moderationNote: string | null;
};

export function ReviewForm(props: {
  bookingId: string;
  token: string;
  review: VisitReview | null;
  onSaved: () => void;
}) {
  const [rating, setRating] = useState(props.review?.rating ?? 0);
  const [text, setText] = useState(props.review?.body ?? '');
  const [previews, setPreviews] = useState<string[]>([]);
  const [photoError, setPhotoError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const previewsRef = useRef(previews);
  previewsRef.current = previews;

  useEffect(() => () => {
    for (const url of previewsRef.current) URL.revokeObjectURL(url);
  }, []);

  function choosePhotos(list: FileList | null) {
    const files = [...(list ?? [])];
    const messages: string[] = [];
    const next = [...previews];
    if (previews.length + files.length > maxPhotos) messages.push('You can add up to 3 photos.');
    for (const file of files) {
      if (next.length >= maxPhotos) break;
      if (!allowed.has(file.type)) {
        messages.push(`${file.name} must be a JPEG, PNG, or WebP image.`);
        continue;
      }
      if (file.size > maxBytes) {
        messages.push(`${file.name} is larger than 5 MB.`);
        continue;
      }
      next.push(URL.createObjectURL(file));
    }
    setPreviews(next);
    setPhotoError(messages[0] ?? '');
  }

  function removePhoto(url: string) {
    URL.revokeObjectURL(url);
    setPreviews(previews.filter((item) => item !== url));
  }

  async function save() {
    if (rating < 1) {
      setError('Choose a star rating.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api(`/api/booking/bookings/${props.bookingId}/review`, {
        method: props.review ? 'PATCH' : 'POST',
        body: JSON.stringify({ rating, body: text.trim() || undefined }),
      }, props.token);
      props.onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The review could not be saved');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="review" className="mt-6 rounded-3xl border border-line bg-panel p-5 text-sm">
      <h2 className="font-display text-xl">{props.review ? 'Your review' : 'Rate this visit'}</h2>
      <p className="mt-2 text-mint">{props.review ? 'Submitted' : 'Choose a star rating. A written note is optional.'}</p>
      {props.review?.status === 'REJECTED' && props.review.moderationNote && (
        <p className="mt-3 text-muted">{props.review.moderationNote}</p>
      )}
      {props.review ? (
        <div className="mt-4">
          <p aria-label={`${props.review.rating} out of 5`}>
            <StarRow value={props.review.rating} />
          </p>
          <p className="mt-2 text-muted">{props.review.rating} out of 5</p>
          {props.review.body && <p className="mt-3 leading-6">{props.review.body}</p>}
        </div>
      ) : (
        <div className="mt-4 grid gap-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Your rating</p>
            <div className="mt-2 flex gap-2" role="group" aria-label="Star rating">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  aria-label={`${star} star`}
                  aria-pressed={rating === star}
                  onClick={() => setRating(star)}
                  className={`grid h-11 w-11 place-items-center rounded-2xl border text-xl ${rating >= star ? 'border-warn text-warn' : 'border-line text-muted'}`}
                >
                  ★
                </button>
              ))}
            </div>
            <p className="mt-2 text-muted">{rating > 0 ? `${rating} out of 5` : 'Tap a star'}</p>
          </div>
          <label className="grid gap-2">
            <span className="text-xs uppercase tracking-wide text-muted">Your review</span>
            <textarea
              className="rounded-2xl border border-line bg-void px-3 py-2"
              rows={4}
              maxLength={1000}
              value={text}
              placeholder="Write about the visit (optional)"
              onChange={(event) => setText(event.target.value)}
            />
            <span className="text-xs text-muted">{text.length} / 1000</span>
          </label>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Photos</p>
            <p className="mt-1 text-muted">Add up to 3 photos. They stay on this screen and are not saved with the review.</p>
            <div className="mt-3 flex flex-wrap gap-3">
              {previews.map((url, index) => (
                <div key={url} className="relative">
                  <img src={url} alt={`Selected photo ${index + 1}`} className="h-24 w-24 rounded-2xl object-cover" />
                  <button
                    type="button"
                    aria-label={`Remove photo ${index + 1}`}
                    onClick={() => removePhoto(url)}
                    className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-void text-xs"
                  >
                    ×
                  </button>
                </div>
              ))}
              {previews.length < maxPhotos && (
                <label className="grid h-24 w-24 cursor-pointer place-items-center rounded-2xl border border-dashed border-line px-2 text-center text-xs text-mint">
                  Add photos
                  <input
                    className="sr-only"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    onChange={(event) => {
                      choosePhotos(event.target.files);
                      event.target.value = '';
                    }}
                  />
                </label>
              )}
            </div>
            {photoError && <p className="mt-2 text-danger">{photoError}</p>}
          </div>
          {error && <p className="text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={saving} onClick={() => void save()} className="rounded-full bg-mint px-4 py-2 font-semibold text-mint-ink">
              {saving ? 'Saving…' : 'Submit review'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
