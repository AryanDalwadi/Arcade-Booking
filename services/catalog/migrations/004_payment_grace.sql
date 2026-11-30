ALTER TABLE booking_rules
  ADD COLUMN IF NOT EXISTS payment_grace_minutes integer NOT NULL DEFAULT 10;
ALTER TABLE booking_rules DROP CONSTRAINT IF EXISTS booking_rules_payment_grace_check;
ALTER TABLE booking_rules
  ADD CONSTRAINT booking_rules_payment_grace_check
  CHECK (payment_grace_minutes BETWEEN 1 AND 120);
