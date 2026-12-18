import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { StarRow } from './Stars';

const limits = {
  image: { max: 3, bytes: 5 * 1024 * 1024, label: '3 photos' },
  video: { max: 1, bytes: 50 * 1024 * 1024, label: '1 video' },
  file: { max: 1, bytes: 10 * 1024 * 1024, label: '1 PDF' },
} as const;

type FileKind = keyof typeof limits;

const types: Record<string, FileKind> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'video/mp4': 'video',
  'video/webm': 'video',
  'application/pdf': 'file',
};

type LocalFile = { id: string; file: File; url: string; kind: FileKind };

export type ReviewMedia = { kind: FileKind; url: string };

export type VisitReview = {
  id: string;
  bookingId: string;
  rating: number;
  body: string | null;
  status: 'PENDING' | 'APPROVED' | 'HIDDEN' | 'REJECTED';
  displayName: string;
  createdAt: string;
  moderationNote: string | null;
  media?: ReviewMedia[];
};

export function ReviewForm(props: {
  bookingId: string;
  token: string;
  review: VisitReview | null;
  onSaved: () => void;
}) {
  const [rating, setRating] = useState(props.review?.rating ?? 0);
  const [text, setText] = useState(props.review?.body ?? '');
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [photoError, setPhotoError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const filesRef = useRef(files);
  filesRef.current = files;

  useEffect(() => () => {
    for (const item of filesRef.current) URL.revokeObjectURL(item.url);
  }, []);

  function chooseFiles(list: FileList | null) {
    const incoming = [...(list ?? [])];
    const messages: string[] = [];
    const next = [...files];
    for (const file of incoming) {
      const kind = types[file.type];
      if (!kind) {
        messages.push(`${file.name} must be a JPEG, PNG, WebP, MP4, WebM, or PDF.`);
        continue;
      }
      const rule = limits[kind];
      if (next.filter((item) => item.kind === kind).length >= rule.max) {
        messages.push(`You can add up to ${rule.label}.`);
        continue;
      }
      if (file.size > rule.bytes) {
        messages.push(`${file.name} is larger than ${kind === 'image' ? '5 MB' : kind === 'video' ? '50 MB' : '10 MB'}.`);
        continue;
      }
      next.push({ id: `${file.name}-${file.size}-${next.length}`, file, url: URL.createObjectURL(file), kind });
    }
    setFiles(next);
    setPhotoError(messages[0] ?? '');
  }

  function removeFile(id: string) {
    const item = files.find((entry) => entry.id === id);
    if (item) URL.revokeObjectURL(item.url);
    setFiles(files.filter((entry) => entry.id !== id));
  }

  async function save() {
    if (rating < 1) {
      setError('Choose a star rating.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const media = [];
      for (const item of files) {
        const signed = await api<{
          cloudName: string;
          apiKey: string;
          timestamp: number;
          signature: string;
          publicId: string;
          resourceType: string;
          uploadPreset: string;
        }>(`/api/booking/bookings/${props.bookingId}/review/uploads`, {
          method: 'POST',
          body: JSON.stringify({ contentType: item.file.type, bytes: item.file.size }),
        }, props.token);
        const upload = new FormData();
        upload.append('file', item.file);
        upload.append('api_key', signed.apiKey);
        upload.append('timestamp', String(signed.timestamp));
        upload.append('public_id', signed.publicId);
        upload.append('type', 'authenticated');
        upload.append('upload_preset', signed.uploadPreset);
        upload.append('signature', signed.signature);
        const response = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/${signed.resourceType}/upload`, { method: 'POST', body: upload });
        const payload = await response.json() as { public_id?: string; resource_type?: string; bytes?: number; error?: { message?: string } };
        if (!response.ok || !payload.public_id) throw new Error(payload.error?.message || 'The file could not be uploaded');
        media.push({ publicId: payload.public_id, resourceType: payload.resource_type, bytes: payload.bytes });
      }
      await api(`/api/booking/bookings/${props.bookingId}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating, body: text.trim() || undefined, media: media.length > 0 ? media : undefined }),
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
          <ReviewMediaList media={props.review.media ?? []} />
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
            <p className="text-xs uppercase tracking-wide text-muted">Files</p>
            <p className="mt-1 text-muted">Add up to 3 photos, 1 video, and 1 PDF. Photos up to 5 MB, video up to 50 MB, PDF up to 10 MB.</p>
            <div className="mt-3 flex flex-wrap gap-3">
              {files.map((item, index) => (
                <div key={item.id} className="relative">
                  {item.kind === 'image' && <img src={item.url} alt="" className="h-24 w-24 rounded-2xl object-cover" />}
                  {item.kind === 'video' && <video src={item.url} className="h-24 w-40 rounded-2xl object-cover" muted />}
                  {item.kind === 'file' && <p className="grid h-24 w-40 place-items-center rounded-2xl border border-line px-2 text-center text-xs">{item.file.name}</p>}
                  <button
                    type="button"
                    aria-label={`Remove file ${index + 1}`}
                    onClick={() => removeFile(item.id)}
                    className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-void text-xs"
                  >
                    ×
                  </button>
                </div>
              ))}
              <label className="grid h-24 w-24 cursor-pointer place-items-center rounded-2xl border border-dashed border-line px-2 text-center text-xs text-mint">
                Add files
                <input
                  className="sr-only"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,application/pdf"
                  multiple
                  onChange={(event) => {
                    chooseFiles(event.target.files);
                    event.target.value = '';
                  }}
                />
              </label>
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

function ReviewMediaList(props: { media: ReviewMedia[] }) {
  if (props.media.length === 0) return null;
  return (
    <div className="mt-4 flex flex-wrap gap-3">
      {props.media.map((item) => (
        item.kind === 'image' ? <img key={item.url} src={item.url} alt="" className="h-28 w-28 rounded-2xl object-cover" />
          : item.kind === 'video' ? <video key={item.url} src={item.url} controls className="h-40 max-w-full rounded-2xl" />
            : <a key={item.url} href={item.url} className="text-mint underline">Open PDF</a>
      ))}
    </div>
  );
}
