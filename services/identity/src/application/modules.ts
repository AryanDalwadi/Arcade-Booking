import { Router } from 'express';
import { replaceGroupModulesSchema, userGroupIdParamSchema } from '@arcade/contracts';
import { readAuthContext, requireAnyRole, requireAuth } from '@arcade/service-auth';
import { Postgres } from '../adapters/postgres';

type ModuleRow = {
  id: string;
  code: string;
  label: string;
  description: string;
  icon: string;
  url: string;
  priority: number;
  active: boolean;
};

export function moduleRoutes(db: Postgres): Router {
  const router = Router();

  router.get('/modules/access', requireAuth, async (req, res) => {
    const context = readAuthContext(req);
    if (!context) {
      return res.status(401).json({ success: false, message: 'Verified user context is required', code: 'AUTH_CONTEXT_REQUIRED' });
    }
    const modules = context.roles.has('ADMIN')
      ? await db.query<ModuleRow>(
        `SELECT id, code, label, description, icon, url, priority, active
         FROM app_modules WHERE active = true ORDER BY priority, label`,
      )
      : await db.query<ModuleRow>(
        `SELECT DISTINCT m.id, m.code, m.label, m.description, m.icon, m.url, m.priority, m.active
         FROM app_modules m
         JOIN user_group_modules gm ON gm.module_id = m.id
         JOIN user_group_members ugm ON ugm.group_id = gm.group_id
         WHERE ugm.user_id = $1 AND m.active = true
         ORDER BY m.priority, m.label`,
        [context.subject],
      );
    return res.json({ success: true, data: modules.rows.map(publicModule) });
  });

  router.get('/modules', requireAnyRole('ADMIN'), async (_req, res) => {
    const modules = await db.query<ModuleRow>(
      `SELECT id, code, label, description, icon, url, priority, active
       FROM app_modules ORDER BY priority, label`,
    );
    return res.json({ success: true, data: modules.rows.map(publicModule) });
  });

  router.get('/user-groups/:groupId/modules', requireAnyRole('ADMIN'), async (req, res) => {
    const { groupId } = userGroupIdParamSchema.parse(req.params);
    const assigned = await db.query<{ module_id: string }>(
      'SELECT module_id FROM user_group_modules WHERE group_id=$1',
      [groupId],
    );
    return res.json({ success: true, data: { groupId, moduleIds: assigned.rows.map((row) => row.module_id) } });
  });

  router.put('/user-groups/:groupId/modules', requireAnyRole('ADMIN'), async (req, res) => {
    const { groupId } = userGroupIdParamSchema.parse(req.params);
    const input = replaceGroupModulesSchema.parse(req.body);
    const group = await db.query('SELECT 1 FROM user_groups WHERE id=$1', [groupId]);
    if (!group.rowCount) {
      return res.status(404).json({ success: false, message: 'User group was not found', code: 'GROUP_NOT_FOUND' });
    }
    if (input.moduleIds.length > 0) {
      const found = await db.query<{ id: string }>(
        'SELECT id FROM app_modules WHERE id = ANY($1::uuid[])',
        [input.moduleIds],
      );
      if (found.rows.length !== new Set(input.moduleIds).size) {
        return res.status(400).json({ success: false, message: 'One or more modules were not found', code: 'MODULE_NOT_FOUND' });
      }
    }
    await db.transaction(async (client) => {
      await client.query('DELETE FROM user_group_modules WHERE group_id=$1', [groupId]);
      for (const moduleId of new Set(input.moduleIds)) {
        await client.query(
          'INSERT INTO user_group_modules(group_id, module_id) VALUES($1,$2)',
          [groupId, moduleId],
        );
      }
    });
    return res.json({ success: true, data: { groupId, moduleIds: [...new Set(input.moduleIds)] } });
  });

  return router;
}

function publicModule(row: ModuleRow) {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    description: row.description,
    icon: row.icon,
    url: row.url,
    priority: row.priority,
    active: row.active,
  };
}
