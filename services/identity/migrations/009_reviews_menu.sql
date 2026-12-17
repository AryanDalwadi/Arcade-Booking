INSERT INTO menus (id, label, icon, url, priority, active, expandable, sys_admin)
VALUES
  ('a1000000-0000-4000-8000-000000000011', 'Reviews', '☆', '/admin/reviews', 17, true, false, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO menu_rights (menu_id, role, can_all, can_add, can_delete, can_edit, can_details)
VALUES
  ('a1000000-0000-4000-8000-000000000011', 'STAFF', false, false, false, true, true)
ON CONFLICT (menu_id, role) DO NOTHING;
