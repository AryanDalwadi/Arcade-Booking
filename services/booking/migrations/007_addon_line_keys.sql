ALTER TABLE party_hold_addons ADD COLUMN IF NOT EXISTS line_key text;
UPDATE party_hold_addons SET line_key = addon_id::text WHERE line_key IS NULL;
ALTER TABLE party_hold_addons ALTER COLUMN line_key SET NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'party_hold_addons'::regclass
      AND contype = 'p'
      AND pg_get_constraintdef(oid) LIKE '%line_key%'
  ) THEN
    ALTER TABLE party_hold_addons DROP CONSTRAINT IF EXISTS party_hold_addons_pkey;
    ALTER TABLE party_hold_addons ADD PRIMARY KEY (hold_id, line_key);
  END IF;
END $$;

ALTER TABLE booking_addons ADD COLUMN IF NOT EXISTS line_key text;
UPDATE booking_addons SET line_key = addon_id::text WHERE line_key IS NULL;
ALTER TABLE booking_addons ALTER COLUMN line_key SET NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'booking_addons'::regclass
      AND contype = 'p'
      AND pg_get_constraintdef(oid) LIKE '%line_key%'
  ) THEN
    ALTER TABLE booking_addons DROP CONSTRAINT IF EXISTS booking_addons_pkey;
    ALTER TABLE booking_addons ADD PRIMARY KEY (booking_id, line_key);
  END IF;
END $$;
