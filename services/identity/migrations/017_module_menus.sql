ALTER TABLE menus
  ADD COLUMN IF NOT EXISTS module_id uuid REFERENCES app_modules(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS menus_module_id_idx ON menus(module_id);

ALTER TABLE user_groups
  ADD COLUMN IF NOT EXISTS default_module_id uuid REFERENCES app_modules(id) ON DELETE SET NULL;

UPDATE menus SET description = label WHERE description = '';

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000001'
WHERE module_id IS NULL AND url IN ('/admin/dashboard');

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000002'
WHERE module_id IS NULL AND url IN (
  '/admin/users',
  '/admin/user-groups',
  '/admin/menus',
  '/admin/menu-rights',
  '/admin/modules',
  '/admin/module-master',
  '/admin/module-assignment'
);

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000003'
WHERE module_id IS NULL AND (url = '/admin/bookings' OR url LIKE '/admin/bookings/%' OR url IN ('/admin/walk-in', '/admin/reviews'));

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000004'
WHERE module_id IS NULL AND url IN (
  '/admin/venues',
  '/admin/party-types',
  '/admin/inclusions',
  '/admin/addons',
  '/admin/package-defaults',
  '/admin/booking-rules',
  '/admin/tax-settings'
);

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000005'
WHERE module_id IS NULL AND url IN ('/admin/catalog');

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000006'
WHERE module_id IS NULL AND url IN ('/admin/analytics');

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000007'
WHERE module_id IS NULL AND url IN ('/admin/loyalty', '/admin/coupons');

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000008'
WHERE module_id IS NULL AND (url = '/admin/staff' OR url LIKE '/admin/staff/%');

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000009'
WHERE module_id IS NULL AND url IN ('/admin/notifications');

UPDATE menus child
SET module_id = parent.module_id
FROM menus parent
WHERE child.parent_id = parent.id
  AND child.module_id IS NULL
  AND parent.module_id IS NOT NULL;

INSERT INTO menus (id, parent_id, module_id, label, icon, url, description, priority, active, expandable, sys_admin)
VALUES
  ('a2000000-0000-4000-8000-000000000011', NULL, 'b1000000-0000-4000-8000-000000000002', 'Module Master', '▦', '/admin/module-master', 'Create and update application modules', 9, true, false, true),
  ('a2000000-0000-4000-8000-000000000012', NULL, 'b1000000-0000-4000-8000-000000000002', 'Module Assignment', '⚑', '/admin/module-assignment', 'Assign modules to a user group', 10, true, false, true)
ON CONFLICT (id) DO NOTHING;

UPDATE menus SET module_id = 'b1000000-0000-4000-8000-000000000002'
WHERE id IN (
  'a2000000-0000-4000-8000-000000000011',
  'a2000000-0000-4000-8000-000000000012'
);

UPDATE user_groups ug
SET default_module_id = m.id
FROM app_modules m
WHERE ug.default_module_id IS NULL
  AND ug.name = 'ADMIN'
  AND m.code = 'command-center';

UPDATE user_groups ug
SET default_module_id = m.id
FROM app_modules m
WHERE ug.default_module_id IS NULL
  AND ug.name = 'STAFF'
  AND m.code = 'command-center';
