INSERT INTO menus (id, label, icon, url, priority, active, expandable, sys_admin)
VALUES
  ('a1000000-0000-4000-8000-00000000000e', 'Add-ons', '+', '/admin/addons', 14, true, false, true)
ON CONFLICT (id) DO NOTHING;
