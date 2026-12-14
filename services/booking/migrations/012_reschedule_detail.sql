ALTER TABLE booking_reschedules
  ADD COLUMN IF NOT EXISTS from_package_code text,
  ADD COLUMN IF NOT EXISTS to_package_code text,
  ADD COLUMN IF NOT EXISTS from_guest_count integer,
  ADD COLUMN IF NOT EXISTS to_guest_count integer,
  ADD COLUMN IF NOT EXISTS from_addons jsonb,
  ADD COLUMN IF NOT EXISTS to_addons jsonb,
  ADD COLUMN IF NOT EXISTS from_promotion_name text,
  ADD COLUMN IF NOT EXISTS to_promotion_name text,
  ADD COLUMN IF NOT EXISTS points_delta integer;
