import { Router } from 'express';
import {
  createModuleSchema,
  moduleIdParamSchema,
  replaceGroupModulesSchema,
  updateModuleSchema,
  userGroupIdParamSchema,
} from '@arcade/contracts';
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
    const defaultModuleId = await loadDefaultModuleId(db, context.subject, modules.rows.map((row) => row.id));
    return res.json({
      success: true,
      data: modules.rows.map((row) => publicModule(row, defaultModuleId)),
    });
  });

  router.get('/modules', requireAnyRole('ADMIN'), async (_req, res) => {
    const modules = await db.query<ModuleRow>(
      `SELECT id, code, label, description, icon, url, priority, active
       FROM app_modules ORDER BY priority, label`,
    );
    return res.json({ success: true, data: modules.rows.map((row) => publicModule(row)) });
  });

  router.post('/modules', requireAnyRole('ADMIN'), async (req, res) => {
    const input = createModuleSchema.parse(req.body);
    const code = input.code ?? slugCode(input.label);
    const existing = await db.query('SELECT 1 FROM app_modules WHERE code = $1', [code]);
    if (existing.rowCount) {
      return res.status(409).json({ success: false, message: 'A module with this code already exists', code: 'MODULE_CODE_TAKEN' });
    }
    const created = await db.query<ModuleRow>(
      `INSERT INTO app_modules(code, label, description, icon, url, priority, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, code, label, description, icon, url, priority, active`,
      [
        code,
        input.label,
        input.description ?? '',
        input.icon,
        input.url,
        input.priority ?? 0,
        input.active ?? true,
      ],
    );
    const row = created.rows[0];
    if (!row) {
      return res.status(500).json({ success: false, message: 'Could not create module', code: 'MODULE_CREATE_FAILED' });
    }
    return res.status(201).json({ success: true, data: publicModule(row) });
  });

  router.patch('/modules/:id', requireAnyRole('ADMIN'), async (req, res) => {
    const { id } = moduleIdParamSchema.parse(req.params);
    const input = updateModuleSchema.parse(req.body);
    const existing = await loadModule(db, id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Module was not found', code: 'MODULE_NOT_FOUND' });
    }
    const nextCode = input.code ?? existing.code;
    if (nextCode !== existing.code) {
      const taken = await db.query('SELECT 1 FROM app_modules WHERE code = $1 AND id <> $2', [nextCode, id]);
      if (taken.rowCount) {
        return res.status(409).json({ success: false, message: 'A module with this code already exists', code: 'MODULE_CODE_TAKEN' });
      }
    }
    const updated = await db.query<ModuleRow>(
      `UPDATE app_modules
       SET code = $2, label = $3, description = $4, icon = $5, url = $6, priority = $7, active = $8
       WHERE id = $1
       RETURNING id, code, label, description, icon, url, priority, active`,
      [
        id,
        nextCode,
        input.label ?? existing.label,
        input.description ?? existing.description,
        input.icon ?? existing.icon,
        input.url ?? existing.url,
        input.priority ?? existing.priority,
        input.active ?? existing.active,
      ],
    );
    const row = updated.rows[0];
    if (!row) {
      return res.status(404).json({ success: false, message: 'Module was not found', code: 'MODULE_NOT_FOUND' });
    }
    return res.json({ success: true, data: publicModule(row) });
  });

  router.delete('/modules/:id', requireAnyRole('ADMIN'), async (req, res) => {
    const { id } = moduleIdParamSchema.parse(req.params);
    const existing = await loadModule(db, id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Module was not found', code: 'MODULE_NOT_FOUND' });
    }
    const menus = await db.query('SELECT 1 FROM menus WHERE module_id = $1 LIMIT 1', [id]);
    if (menus.rowCount) {
      return res.status(409).json({
        success: false,
        message: 'Move or delete menus in this module before deleting it',
        code: 'MODULE_HAS_MENUS',
      });
    }
    await db.query('DELETE FROM app_modules WHERE id = $1', [id]);
    return res.status(204).send();
  });

  router.get('/user-groups/:groupId/modules', requireAnyRole('ADMIN'), async (req, res) => {
    const { groupId } = userGroupIdParamSchema.parse(req.params);
    const group = await db.query<{ default_module_id: string | null }>(
      'SELECT default_module_id FROM user_groups WHERE id=$1',
      [groupId],
    );
    if (!group.rowCount) {
      return res.status(404).json({ success: false, message: 'User group was not found', code: 'GROUP_NOT_FOUND' });
    }
    const assigned = await db.query<{ module_id: string }>(
      'SELECT module_id FROM user_group_modules WHERE group_id=$1',
      [groupId],
    );
    return res.json({
      success: true,
      data: {
        groupId,
        moduleIds: assigned.rows.map((row) => row.module_id),
        defaultModuleId: group.rows[0]?.default_module_id ?? null,
      },
    });
  });

  router.put('/user-groups/:groupId/modules', requireAnyRole('ADMIN'), async (req, res) => {
    const { groupId } = userGroupIdParamSchema.parse(req.params);
    const input = replaceGroupModulesSchema.parse(req.body);
    const group = await db.query<{ default_module_id: string | null }>(
      'SELECT default_module_id FROM user_groups WHERE id=$1',
      [groupId],
    );
    if (!group.rowCount) {
      return res.status(404).json({ success: false, message: 'User group was not found', code: 'GROUP_NOT_FOUND' });
    }
    const moduleIds = [...new Set(input.moduleIds)];
    if (moduleIds.length > 0) {
      const found = await db.query<{ id: string }>(
        'SELECT id FROM app_modules WHERE id = ANY($1::uuid[])',
        [moduleIds],
      );
      if (found.rows.length !== moduleIds.length) {
        return res.status(400).json({ success: false, message: 'One or more modules were not found', code: 'MODULE_NOT_FOUND' });
      }
    }
    const requestedDefault = input.defaultModuleId === undefined
      ? group.rows[0]?.default_module_id ?? null
      : input.defaultModuleId;
    const defaultModuleId = requestedDefault && moduleIds.includes(requestedDefault)
      ? requestedDefault
      : moduleIds[0] ?? null;
    if (input.defaultModuleId && !moduleIds.includes(input.defaultModuleId)) {
      return res.status(400).json({
        success: false,
        message: 'The default module must be one of the assigned modules',
        code: 'DEFAULT_MODULE_NOT_ASSIGNED',
      });
    }
    await db.transaction(async (client) => {
      await client.query('DELETE FROM user_group_modules WHERE group_id=$1', [groupId]);
      for (const moduleId of moduleIds) {
        await client.query(
          'INSERT INTO user_group_modules(group_id, module_id) VALUES($1,$2)',
          [groupId, moduleId],
        );
      }
      await client.query('UPDATE user_groups SET default_module_id = $2 WHERE id = $1', [groupId, defaultModuleId]);
    });
    return res.json({ success: true, data: { groupId, moduleIds, defaultModuleId } });
  });

  return router;
}

async function loadModule(db: Postgres, id: string): Promise<ModuleRow | null> {
  const result = await db.query<ModuleRow>(
    `SELECT id, code, label, description, icon, url, priority, active FROM app_modules WHERE id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}

async function loadDefaultModuleId(db: Postgres, userId: string, allowedIds: string[]): Promise<string | null> {
  if (allowedIds.length === 0) return null;
  const result = await db.query<{ default_module_id: string | null }>(
    `SELECT ug.default_module_id
     FROM user_groups ug
     JOIN user_group_members ugm ON ugm.group_id = ug.id
     WHERE ugm.user_id = $1 AND ug.default_module_id IS NOT NULL
     ORDER BY ug.name
     LIMIT 1`,
    [userId],
  );
  const preferred = result.rows[0]?.default_module_id ?? null;
  if (preferred && allowedIds.includes(preferred)) return preferred;
  return allowedIds[0] ?? null;
}

function slugCode(label: string): string {
  const slug = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'module';
}

function publicModule(row: ModuleRow, defaultModuleId?: string | null) {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    description: row.description,
    icon: row.icon,
    url: row.url,
    priority: row.priority,
    active: row.active,
    ...(defaultModuleId !== undefined ? { isDefault: row.id === defaultModuleId } : {}),
  };
}
