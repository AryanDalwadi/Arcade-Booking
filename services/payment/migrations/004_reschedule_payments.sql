ALTER TABLE payments ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'BOOKING';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reschedule_start_at timestamptz;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_purpose_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_purpose_check CHECK (purpose IN ('BOOKING', 'RESCHEDULE'));
