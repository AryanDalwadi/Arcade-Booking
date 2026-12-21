ALTER TABLE bookings ADD COLUMN IF NOT EXISTS taxable_cents integer;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cgst_cents integer;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS sgst_cents integer;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS igst_cents integer;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS tax_snapshot jsonb;

ALTER TABLE party_holds ADD COLUMN IF NOT EXISTS tax_snapshot jsonb;
