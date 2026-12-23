CREATE TABLE IF NOT EXISTS staff_default_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL UNIQUE REFERENCES staff_profiles(id),
  venue_id uuid NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
