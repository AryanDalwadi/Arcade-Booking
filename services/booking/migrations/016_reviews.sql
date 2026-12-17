CREATE TABLE IF NOT EXISTS booking_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES bookings(id),
  user_id uuid NOT NULL,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text CHECK (body IS NULL OR char_length(body) <= 1000),
  status text NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'HIDDEN', 'REJECTED')),
  venue_id uuid,
  machine_id uuid,
  package_code text,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  moderated_at timestamptz,
  moderated_by uuid,
  moderation_note text
);

CREATE INDEX IF NOT EXISTS booking_reviews_venue_status_idx ON booking_reviews (venue_id, status);
CREATE INDEX IF NOT EXISTS booking_reviews_package_status_idx ON booking_reviews (package_code, status);
CREATE INDEX IF NOT EXISTS booking_reviews_machine_status_idx ON booking_reviews (machine_id, status);
