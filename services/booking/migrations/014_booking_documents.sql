CREATE OR REPLACE FUNCTION booking_financial_year(at timestamptz)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN EXTRACT(MONTH FROM at AT TIME ZONE 'Asia/Kolkata') >= 4
      THEN to_char(at AT TIME ZONE 'Asia/Kolkata', 'YYYY')
        || '-'
        || lpad((((EXTRACT(YEAR FROM at AT TIME ZONE 'Asia/Kolkata'))::int + 1) % 100)::text, 2, '0')
    ELSE ((EXTRACT(YEAR FROM at AT TIME ZONE 'Asia/Kolkata'))::int - 1)::text
      || '-'
      || to_char(at AT TIME ZONE 'Asia/Kolkata', 'YY')
  END
$$;

CREATE TABLE IF NOT EXISTS booking_sequences (
  financial_year text PRIMARY KEY,
  last_value integer NOT NULL CHECK (last_value >= 0)
);

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS financial_year text;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS sequence_no integer;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booking_number text;

CREATE UNIQUE INDEX IF NOT EXISTS bookings_booking_number_key ON bookings (booking_number);

CREATE TABLE IF NOT EXISTS booking_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('BILL', 'CREDIT_NOTE')),
  sequence_no integer NOT NULL CHECK (sequence_no > 0),
  document_number text NOT NULL,
  payment_id uuid,
  refund_id uuid,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  currency char(3) NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, kind, sequence_no),
  UNIQUE (document_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS booking_documents_payment_key
  ON booking_documents (payment_id) WHERE payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS booking_documents_refund_key
  ON booking_documents (refund_id) WHERE refund_id IS NOT NULL;

DO $$
DECLARE
  rec record;
  fy text;
  n integer;
BEGIN
  FOR rec IN
    SELECT id, created_at
    FROM bookings
    WHERE booking_number IS NULL
    ORDER BY created_at, id
  LOOP
    fy := booking_financial_year(rec.created_at);
    INSERT INTO booking_sequences(financial_year, last_value)
    VALUES (fy, 1)
    ON CONFLICT (financial_year)
    DO UPDATE SET last_value = booking_sequences.last_value + 1
    RETURNING last_value INTO n;
    UPDATE bookings
    SET financial_year = fy,
        sequence_no = n,
        booking_number = fy || '/' || lpad(n::text, GREATEST(3, length(n::text)), '0')
    WHERE id = rec.id;
  END LOOP;
END $$;
