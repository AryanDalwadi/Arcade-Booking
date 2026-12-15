ALTER TABLE booking_rules
  ADD COLUMN IF NOT EXISTS cancellation_cutoff_hours integer NOT NULL DEFAULT 24;
ALTER TABLE booking_rules
  ADD COLUMN IF NOT EXISTS cancellation_mode text NOT NULL DEFAULT 'AUTO';
ALTER TABLE booking_rules
  ADD COLUMN IF NOT EXISTS cancellation_fee_percent integer NOT NULL DEFAULT 0;

ALTER TABLE booking_rules DROP CONSTRAINT IF EXISTS booking_rules_cancellation_cutoff_check;
ALTER TABLE booking_rules
  ADD CONSTRAINT booking_rules_cancellation_cutoff_check
  CHECK (cancellation_cutoff_hours BETWEEN 0 AND 720);

ALTER TABLE booking_rules DROP CONSTRAINT IF EXISTS booking_rules_cancellation_mode_check;
ALTER TABLE booking_rules
  ADD CONSTRAINT booking_rules_cancellation_mode_check
  CHECK (cancellation_mode IN ('AUTO', 'APPROVAL'));

ALTER TABLE booking_rules DROP CONSTRAINT IF EXISTS booking_rules_cancellation_fee_check;
ALTER TABLE booking_rules
  ADD CONSTRAINT booking_rules_cancellation_fee_check
  CHECK (cancellation_fee_percent BETWEEN 0 AND 100);
