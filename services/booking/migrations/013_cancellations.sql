CREATE TABLE IF NOT EXISTS booking_cancellations (
  id uuid PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('REQUESTED', 'APPROVED', 'REJECTED', 'APPLIED')),
  reason_code text NOT NULL CHECK (reason_code IN ('CHANGE_OF_PLANS', 'BOOKED_BY_MISTAKE', 'FOUND_ANOTHER_TIME', 'OTHER')),
  note text,
  requested_by uuid NOT NULL,
  decided_by uuid,
  cutoff_hours integer NOT NULL CHECK (cutoff_hours BETWEEN 0 AND 720),
  mode text NOT NULL CHECK (mode IN ('AUTO', 'APPROVAL')),
  fee_percent integer NOT NULL CHECK (fee_percent BETWEEN 0 AND 100),
  fee_cents integer NOT NULL CHECK (fee_cents >= 0),
  refund_cents integer NOT NULL CHECK (refund_cents >= 0),
  currency char(3) NOT NULL,
  refund_id uuid,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);

CREATE INDEX IF NOT EXISTS booking_cancellations_booking_idx
  ON booking_cancellations (booking_id, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS booking_cancellations_one_open
  ON booking_cancellations (booking_id)
  WHERE status = 'REQUESTED';
