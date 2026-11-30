ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_deadline_at timestamptz;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS expired_reason text;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cancel_reason text;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS end_at timestamptz;

UPDATE bookings
SET end_at = start_at + (duration_minutes * interval '1 minute')
WHERE end_at IS NULL;

CREATE OR REPLACE FUNCTION bookings_set_end_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.end_at := NEW.start_at + (NEW.duration_minutes * interval '1 minute');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bookings_end_at ON bookings;
CREATE TRIGGER bookings_end_at
  BEFORE INSERT OR UPDATE OF start_at, duration_minutes ON bookings
  FOR EACH ROW EXECUTE FUNCTION bookings_set_end_at();

CREATE TABLE IF NOT EXISTS booking_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid,
  hold_id uuid,
  from_status text,
  to_status text NOT NULL,
  reason text,
  actor_id uuid,
  actor_role text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_status_history_booking_idx
  ON booking_status_history (booking_id, created_at);

CREATE INDEX IF NOT EXISTS party_holds_unclaimed_expiry_idx
  ON party_holds (expires_at)
  WHERE booking_id IS NULL;

CREATE EXTENSION IF NOT EXISTS btree_gist;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bookings_no_party_overlap'
  ) THEN
    ALTER TABLE bookings
      ADD CONSTRAINT bookings_no_party_overlap
      EXCLUDE USING gist (
        venue_id WITH =,
        (COALESCE(party_room_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
        tstzrange(start_at, end_at, '[)') WITH &&
      )
      WHERE (venue_id IS NOT NULL AND status = 'CONFIRMED');
  END IF;
END $$;
