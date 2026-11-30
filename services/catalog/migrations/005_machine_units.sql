ALTER TABLE machines ADD COLUMN IF NOT EXISTS buffer_minutes integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS machine_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  machine_id uuid NOT NULL REFERENCES machines(id),
  label text NOT NULL,
  status text NOT NULL CHECK (status IN ('AVAILABLE', 'MAINTENANCE', 'OUT_OF_SERVICE'))
);
CREATE UNIQUE INDEX IF NOT EXISTS machine_units_machine_label_idx ON machine_units (machine_id, label);
CREATE TABLE IF NOT EXISTS machine_downtime (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES machine_units(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text NOT NULL DEFAULT '',
  CHECK (ends_at > starts_at)
);
INSERT INTO machine_units (machine_id, label, status)
SELECT m.id, '1',
  CASE m.status WHEN 'MAINTENANCE' THEN 'MAINTENANCE' WHEN 'RETIRED' THEN 'OUT_OF_SERVICE' ELSE 'AVAILABLE' END
FROM machines m
WHERE NOT EXISTS (SELECT 1 FROM machine_units u WHERE u.machine_id = m.id);
