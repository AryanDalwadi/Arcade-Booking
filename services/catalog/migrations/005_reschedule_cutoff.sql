ALTER TABLE booking_rules
  ADD COLUMN IF NOT EXISTS reschedule_cutoff_hours integer NOT NULL DEFAULT 24;
ALTER TABLE booking_rules DROP CONSTRAINT IF EXISTS booking_rules_reschedule_cutoff_check;
ALTER TABLE booking_rules
  ADD CONSTRAINT booking_rules_reschedule_cutoff_check
  CHECK (reschedule_cutoff_hours BETWEEN 0 AND 720);
