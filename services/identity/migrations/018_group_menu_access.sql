-- Menu access is granted by user group. Copy existing STAFF/ADMIN role rights
-- onto the matching system groups so those groups keep their current menus.
INSERT INTO group_menu_rights (group_id, menu_id, can_all, can_add, can_delete, can_edit, can_details)
SELECT ug.id, mr.menu_id, mr.can_all, mr.can_add, mr.can_delete, mr.can_edit, mr.can_details
FROM menu_rights mr
JOIN user_groups ug ON ug.name = mr.role
WHERE mr.role IN ('STAFF', 'ADMIN')
ON CONFLICT (group_id, menu_id) DO NOTHING;
