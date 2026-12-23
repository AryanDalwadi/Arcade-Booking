CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SEQUENCE IF NOT EXISTS staff_employee_id_seq START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS staff_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  employee_code text NOT NULL UNIQUE,
  display_name text NOT NULL,
  email text NOT NULL,
  phone text,
  photo_url text,
  designation text NOT NULL,
  department text NOT NULL,
  joining_date date NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff_profile_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  actor_id uuid,
  action text NOT NULL,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff_venue_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  venue_id uuid NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS staff_open_primary_venue_idx
  ON staff_venue_assignments (staff_id)
  WHERE is_primary AND ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS staff_open_venue_idx
  ON staff_venue_assignments (staff_id, venue_id)
  WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS staff_venue_assignments_venue_idx
  ON staff_venue_assignments (venue_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS staff_shift_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL,
  name text NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  venue_id uuid NOT NULL,
  template_id uuid REFERENCES staff_shift_templates(id),
  work_date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  status text NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('PUBLISHED', 'CANCELLED')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS staff_shifts_staff_date_idx ON staff_shifts (staff_id, work_date);
CREATE INDEX IF NOT EXISTS staff_shifts_venue_date_idx ON staff_shifts (venue_id, work_date);

CREATE TABLE IF NOT EXISTS staff_shift_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id uuid NOT NULL REFERENCES staff_shifts(id),
  actor_id uuid,
  action text NOT NULL,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff_shift_swaps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id uuid NOT NULL REFERENCES staff_shifts(id),
  requester_staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  target_staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  venue_id uuid NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff_leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  venue_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('LEAVE', 'UNAVAILABLE')),
  start_date date NOT NULL,
  end_date date NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS staff_leave_staff_dates_idx ON staff_leave_requests (staff_id, start_date, end_date);

CREATE TABLE IF NOT EXISTS staff_unavailability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  venue_id uuid NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  shift_id uuid NOT NULL REFERENCES staff_shifts(id),
  venue_id uuid NOT NULL,
  check_in_at timestamptz,
  check_out_at timestamptz,
  late boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED', 'MISSING_OUT')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_attendance_shift_idx ON staff_attendance (shift_id);
CREATE INDEX IF NOT EXISTS staff_attendance_venue_idx ON staff_attendance (venue_id, check_in_at);

CREATE TABLE IF NOT EXISTS staff_attendance_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id uuid REFERENCES staff_attendance(id),
  shift_id uuid NOT NULL REFERENCES staff_shifts(id),
  staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  venue_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  check_in_at timestamptz,
  check_out_at timestamptz,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  before_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL,
  title text NOT NULL,
  description text,
  category text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH')),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff_task_assignments (
  task_id uuid NOT NULL REFERENCES staff_tasks(id),
  staff_id uuid NOT NULL REFERENCES staff_profiles(id),
  PRIMARY KEY (task_id, staff_id)
);

CREATE TABLE IF NOT EXISTS staff_task_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES staff_tasks(id),
  actor_id uuid,
  action text NOT NULL,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  venue_id uuid,
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS staff_audit_created_idx ON staff_audit_events (created_at DESC);
