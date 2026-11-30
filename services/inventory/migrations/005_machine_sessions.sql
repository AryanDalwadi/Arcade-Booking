ALTER TABLE reservations ADD COLUMN IF NOT EXISTS unit_id uuid;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS buffer_minutes integer NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS checked_in_at timestamptz;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS completed_at timestamptz;
UPDATE reservations SET unit_id = machine_id WHERE unit_id IS NULL;
