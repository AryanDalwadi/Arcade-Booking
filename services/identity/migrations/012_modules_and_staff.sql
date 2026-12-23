CREATE TABLE IF NOT EXISTS app_modules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  label text NOT NULL,
  description text NOT NULL DEFAULT '',
  icon text NOT NULL,
  url text NOT NULL,
  priority integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_group_modules (
  group_id uuid NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
  module_id uuid NOT NULL REFERENCES app_modules(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, module_id)
);

CREATE TABLE IF NOT EXISTS group_menu_rights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
  menu_id uuid NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
  can_all boolean NOT NULL DEFAULT false,
  can_add boolean NOT NULL DEFAULT false,
  can_delete boolean NOT NULL DEFAULT false,
  can_edit boolean NOT NULL DEFAULT false,
  can_details boolean NOT NULL DEFAULT false,
  UNIQUE (group_id, menu_id)
);

INSERT INTO app_modules (id, code, label, description, icon, url, priority, active)
VALUES
  ('b1000000-0000-4000-8000-000000000001', 'command-center', 'Command Center', 'Operational arcade dashboard', '◫', '/admin/dashboard', 1, true),
  ('b1000000-0000-4000-8000-000000000002', 'admin', 'Admin', 'Users, groups, menus, and rights', '◎', '/admin/users', 2, true),
  ('b1000000-0000-4000-8000-000000000003', 'bookings', 'Bookings', 'Bookings and reviews', '◆', '/admin/bookings', 3, true),
  ('b1000000-0000-4000-8000-000000000004', 'venues', 'Venues', 'Venues, packages, and booking rules', '⌂', '/admin/venues', 4, true),
  ('b1000000-0000-4000-8000-000000000005', 'catalog', 'Catalog', 'Machines and games', '▦', '/admin/catalog', 5, true),
  ('b1000000-0000-4000-8000-000000000006', 'analytics', 'Analytics', 'Revenue and demand reports', '▣', '/admin/analytics', 6, true),
  ('b1000000-0000-4000-8000-000000000007', 'loyalty', 'Loyalty and Coupons', 'Rewards and promotions', '★', '/admin/loyalty', 7, true),
  ('b1000000-0000-4000-8000-000000000008', 'staff', 'Staff', 'Profiles, shifts, attendance, and tasks', '☺', '/admin/staff', 8, true),
  ('b1000000-0000-4000-8000-000000000009', 'notifications', 'Notifications', 'Email delivery log', '✉', '/admin/notifications', 9, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO user_group_modules (group_id, module_id)
SELECT ug.id, m.id
FROM user_groups ug
CROSS JOIN app_modules m
WHERE ug.name = 'ADMIN'
ON CONFLICT DO NOTHING;

INSERT INTO user_group_modules (group_id, module_id)
SELECT ug.id, m.id
FROM user_groups ug
JOIN app_modules m ON m.code IN ('command-center', 'bookings', 'analytics', 'staff')
WHERE ug.name = 'STAFF'
ON CONFLICT DO NOTHING;

INSERT INTO menus (id, parent_id, label, icon, url, priority, active, expandable, sys_admin)
VALUES
  ('a2000000-0000-4000-8000-000000000010', NULL, 'Modules', '▦', '/admin/modules', 0, true, false, true),
  ('a2000000-0000-4000-8000-000000000001', NULL, 'Staff Management', '☺', '/admin/staff', 9, true, true, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO menus (id, parent_id, label, icon, url, priority, active, expandable, sys_admin)
VALUES
  ('a2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000001', 'Staff Dashboard', '◫', '/admin/staff', 1, true, false, true),
  ('a2000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000001', 'Staff Directory', '◎', '/admin/staff/directory', 2, true, false, true),
  ('a2000000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000001', 'Venue Assignments', '⌂', '/admin/staff/assignments', 3, true, false, true),
  ('a2000000-0000-4000-8000-000000000005', 'a2000000-0000-4000-8000-000000000001', 'Shifts', '◷', '/admin/staff/shifts', 4, true, false, true),
  ('a2000000-0000-4000-8000-000000000006', 'a2000000-0000-4000-8000-000000000001', 'Leave', '☰', '/admin/staff/leave', 5, true, false, true),
  ('a2000000-0000-4000-8000-000000000007', 'a2000000-0000-4000-8000-000000000001', 'Attendance', '✓', '/admin/staff/attendance', 6, true, false, true),
  ('a2000000-0000-4000-8000-000000000008', 'a2000000-0000-4000-8000-000000000001', 'Tasks', '◆', '/admin/staff/tasks', 7, true, false, true),
  ('a2000000-0000-4000-8000-000000000009', 'a2000000-0000-4000-8000-000000000001', 'My Staff', '◉', '/admin/staff/me', 8, true, false, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO menu_rights (menu_id, role, can_all, can_add, can_delete, can_edit, can_details)
SELECT id, 'STAFF', false, true, false, true, true
FROM menus
WHERE id::text LIKE 'a2000000-0000-4000-8000-%'
ON CONFLICT (menu_id, role) DO NOTHING;
