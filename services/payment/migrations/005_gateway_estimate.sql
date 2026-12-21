ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_fee_cents integer;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_tax_cents integer;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_fee_source text;
