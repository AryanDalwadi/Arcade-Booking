INSERT INTO menus (id, label, icon, url, priority, active, expandable, sys_admin)
VALUES
  ('a1000000-0000-4000-8000-000000000012', 'Tax settings', '₹', '/admin/tax-settings', 18, true, false, true)
ON CONFLICT (id) DO NOTHING;
