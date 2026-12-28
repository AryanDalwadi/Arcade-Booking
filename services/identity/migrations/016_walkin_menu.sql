INSERT INTO menus (id, label, icon, url, priority, active, expandable, sys_admin)
VALUES
  ('a1000000-0000-4000-8000-000000000016', 'Walk-in Booking', '＋', '/admin/walk-in', 5, true, false, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO menu_rights (menu_id, role, can_all, can_add, can_delete, can_edit, can_details)
VALUES
  ('a1000000-0000-4000-8000-000000000016', 'STAFF', false, true, false, false, true)
ON CONFLICT (menu_id, role) DO NOTHING;

INSERT INTO group_menu_rights (group_id, menu_id, can_all, can_add, can_delete, can_edit, can_details)
SELECT ug.id, 'a1000000-0000-4000-8000-000000000016', false, true, false, false, true
FROM user_groups ug
WHERE ug.name = 'STAFF'
ON CONFLICT (group_id, menu_id) DO NOTHING;
