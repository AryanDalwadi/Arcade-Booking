CREATE TABLE IF NOT EXISTS booking_review_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES booking_reviews(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('image', 'video', 'file')),
  public_id text NOT NULL,
  resource_type text NOT NULL CHECK (resource_type IN ('image', 'video', 'raw')),
  format text NOT NULL DEFAULT '',
  bytes integer NOT NULL CHECK (bytes > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS booking_review_media_review_idx ON booking_review_media (review_id);
