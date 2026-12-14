INSERT INTO menus (id, label, icon, url, priority, active, expandable, sys_admin)
VALUES
  ('a1000000-0000-4000-8000-000000000010', 'Coupons', '%', '/admin/coupons', 16, true, false, true)
ON CONFLICT (id) DO NOTHING;
