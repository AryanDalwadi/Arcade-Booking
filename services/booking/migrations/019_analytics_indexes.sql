CREATE INDEX IF NOT EXISTS bookings_start_at_idx ON bookings (start_at);
CREATE INDEX IF NOT EXISTS bookings_venue_start_idx ON bookings (venue_id, start_at);
CREATE INDEX IF NOT EXISTS bookings_status_start_idx ON bookings (status, start_at);
CREATE INDEX IF NOT EXISTS booking_cancellations_status_created_idx
  ON booking_cancellations (status, created_at);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'analytics_app') THEN
    GRANT SELECT ON booking_cancellations TO analytics_app;
  END IF;
END $$;
