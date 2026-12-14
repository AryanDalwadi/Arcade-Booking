CREATE TABLE IF NOT EXISTS booking_reschedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL,
  from_start_at timestamptz NOT NULL,
  to_start_at timestamptz NOT NULL,
  from_amount_cents integer NOT NULL,
  to_amount_cents integer NOT NULL,
  from_coupon_code text,
  to_coupon_code text,
  from_promotion_id uuid,
  to_promotion_id uuid,
  from_loyalty_discount_cents integer NOT NULL DEFAULT 0,
  to_loyalty_discount_cents integer NOT NULL DEFAULT 0,
  actor_id uuid,
  actor_role text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_reschedules_booking_idx
  ON booking_reschedules (booking_id, created_at);

CREATE TABLE IF NOT EXISTS booking_reschedule_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL,
  start_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  amount_cents integer NOT NULL,
  difference_cents integer NOT NULL,
  quote jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('OPEN', 'COMPLETED', 'EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_reschedule_holds_open_idx
  ON booking_reschedule_holds (booking_id)
  WHERE status = 'OPEN';
