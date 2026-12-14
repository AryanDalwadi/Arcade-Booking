INSERT INTO menus (id, label, icon, url, priority, active, expandable, sys_admin)
VALUES
  ('a1000000-0000-4000-8000-00000000000f', 'Loyalty', '★', '/admin/loyalty', 15, true, false, true)
ON CONFLICT (id) DO NOTHING;
