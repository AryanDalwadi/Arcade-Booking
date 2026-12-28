import bcrypt from 'bcryptjs';
import jwt, { SignOptions } from 'jsonwebtoken';
import { Router } from 'express';
import {
  createGuestCustomerSchema,
  createUserAdminSchema,
  createUserGroupSchema,
  customerLookupQuerySchema,
  customerSearchQuerySchema,
  customerProfileUpdateSchema,
  groupMembershipSchema,
  loginSchema,
  setStaffCodeSchema,
  staffLoginSchema,
  otpSendSchema,
  otpVerifySchema,
  registerUserSchema,
  setUserGroupSchema,
  updateUserGroupSchema,
  updateUserSchema,
  userGroupIdParamSchema,
  userIdParamSchema,
  userRoleSchema,
} from '@arcade/contracts';
import { requireAnyRole, requireAuth, readAuthContext } from '@arcade/service-auth';
import { Postgres } from '../adapters/postgres';
import { RedisAdapter } from '../adapters/redis';
import { Env } from '../config/env';
import { menuRoutes } from './menus';
import { moduleRoutes } from './modules';

type UserRow = {
  id: string;
  email: string | null;
  phone: string | null;
  staff_code: string | null;
  account_status: 'GUEST' | 'REGISTERED';
  mobile_verified: boolean;
  display_name: string;
  password_hash: string | null;
  roles: string[];
  active: boolean;
  group_id: string | null;
  group_name: string | null;
  created_at: Date;
};
type OtpStore = Pick<RedisAdapter, 'get' | 'set' | 'del' | 'incr' | 'expire'>;
const OTP_TTL_SECONDS = 300;
const OTP_RATE_LIMIT = 5;
const OTP_RATE_WINDOW_SECONDS = 900;
type GroupRow = {
  id: string;
  name: string;
  system_admin: boolean;
  active: boolean;
  members: string[];
};
const roleSql = `COALESCE(array_agg(DISTINCT CASE WHEN ug.name='ADMIN' THEN 'ADMIN' WHEN ug.name='CUSTOMER' THEN 'CUSTOMER' WHEN ug.id IS NOT NULL THEN 'STAFF' END) FILTER (WHERE ug.id IS NOT NULL), ARRAY['CUSTOMER']::text[])`;
const SYSTEM_GROUP_NAMES = new Set(['CUSTOMER', 'STAFF', 'ADMIN']);

function isReservedGroupName(name: string): boolean {
  return SYSTEM_GROUP_NAMES.has(name.toUpperCase()) || userRoleSchema.safeParse(name.toUpperCase()).success;
}

async function loadUserById(db: Postgres, id: string): Promise<UserRow | null> {
  const result = await db.query<UserRow>(
    `SELECT u.id,u.email,u.phone,u.staff_code,u.account_status,u.mobile_verified,u.display_name,u.password_hash,u.active,u.created_at,
     ${roleSql} roles,
     (SELECT m.group_id FROM user_group_members m WHERE m.user_id=u.id LIMIT 1) group_id,
     (SELECT g.name FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id LIMIT 1) group_name
     FROM users u
     LEFT JOIN user_group_members m ON m.user_id=u.id
     LEFT JOIN user_groups ug ON ug.id=m.group_id
     WHERE u.id=$1
     GROUP BY u.id`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function bootstrapAdmin(db: Postgres, email?: string): Promise<boolean> {
  if (!email) return false;
  const result = await db.query<{ found: boolean }>(
    `WITH target AS (
       SELECT u.id user_id,ug.id group_id
       FROM users u CROSS JOIN user_groups ug
       WHERE u.email=$1 AND ug.name='ADMIN'
     ), inserted AS (
       INSERT INTO user_group_members(group_id,user_id)
       SELECT group_id,user_id FROM target
       ON CONFLICT DO NOTHING
     )
     SELECT EXISTS(SELECT 1 FROM target) found`,
    [email.toLowerCase()],
  );
  return result.rows[0]?.found ?? false;
}

export function identityRoutes(db: Postgres, env: Env, redis: OtpStore): Router {
  const router = Router();
  router.use(menuRoutes(db));
  router.use(moduleRoutes(db));
  router.get('/internal/users/:id/staff-access', async (req, res) => {
    if (!internalAllowed(req, env)) return internalDenied(res);
    const { id } = userIdParamSchema.parse(req.params);
    const user = await loadUserById(db, id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    const admin = user.roles.includes('ADMIN');
    const modules = admin
      ? await db.query<{ code: string }>('SELECT code FROM app_modules WHERE active = true ORDER BY priority, label')
      : await db.query<{ code: string }>(
        `SELECT DISTINCT m.code
         FROM app_modules m
         JOIN user_group_modules gm ON gm.module_id = m.id
         JOIN user_group_members ugm ON ugm.group_id = gm.group_id
         WHERE ugm.user_id = $1 AND m.active = true
         ORDER BY m.code`,
        [id],
      );
    const menus = admin
      ? await db.query<{ url: string; can_all: boolean; can_add: boolean; can_delete: boolean; can_edit: boolean; can_details: boolean }>(
        `SELECT url, true can_all, true can_add, true can_delete, true can_edit, true can_details
         FROM menus WHERE active = true`,
      )
      : await db.query<{ url: string; can_all: boolean; can_add: boolean; can_delete: boolean; can_edit: boolean; can_details: boolean }>(
        `SELECT m.url,
                bool_or(r.can_all) can_all,
                bool_or(r.can_add) can_add,
                bool_or(r.can_delete) can_delete,
                bool_or(r.can_edit) can_edit,
                bool_or(r.can_details) can_details
         FROM menus m
         JOIN (
           SELECT menu_id, can_all, can_add, can_delete, can_edit, can_details
           FROM menu_rights WHERE role = ANY($2::text[])
           UNION ALL
           SELECT g.menu_id, g.can_all, g.can_add, g.can_delete, g.can_edit, g.can_details
           FROM group_menu_rights g
           JOIN user_group_members ugm ON ugm.group_id = g.group_id
           WHERE ugm.user_id = $1
         ) r ON r.menu_id = m.id
         WHERE m.active = true
         GROUP BY m.url`,
        [id, user.roles],
      );
    return res.json({
      success: true,
      data: {
        admin,
        active: user.active,
        modules: modules.rows.map((row) => row.code),
        menus: menus.rows.map((row) => ({
          url: row.url,
          canAll: row.can_all,
          canAdd: row.can_add,
          canDelete: row.can_delete,
          canEdit: row.can_edit,
          canDetails: row.can_details,
        })),
      },
    });
  });
  router.get('/internal/admin-users', async (req, res) => {
    if (!internalAllowed(req, env)) return internalDenied(res);
    const result = await db.query<UserRow>(
      `SELECT u.id,u.email,u.phone,u.staff_code,u.account_status,u.mobile_verified,u.display_name,u.password_hash,u.active,u.created_at,
       ${roleSql} roles,
       (SELECT m.group_id FROM user_group_members m WHERE m.user_id=u.id LIMIT 1) group_id,
       (SELECT g.name FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id LIMIT 1) group_name
       FROM users u
       LEFT JOIN user_group_members m ON m.user_id=u.id
       LEFT JOIN user_groups ug ON ug.id=m.group_id
       GROUP BY u.id
       HAVING ${roleSql} && ARRAY['ADMIN']::text[]
       ORDER BY u.created_at`,
    );
    return res.json({ success: true, data: result.rows.map(publicUser) });
  });
  router.get('/internal/staff-users', async (req, res) => {
    if (!internalAllowed(req, env)) return internalDenied(res);
    const result = await db.query<UserRow>(
      `SELECT u.id,u.email,u.phone,u.staff_code,u.account_status,u.mobile_verified,u.display_name,u.password_hash,u.active,u.created_at,
       ${roleSql} roles,
       (SELECT m.group_id FROM user_group_members m WHERE m.user_id=u.id LIMIT 1) group_id,
       (SELECT g.name FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id LIMIT 1) group_name
       FROM users u
       LEFT JOIN user_group_members m ON m.user_id=u.id
       LEFT JOIN user_groups ug ON ug.id=m.group_id
       GROUP BY u.id
       HAVING ${roleSql} && ARRAY['STAFF']::text[]
       ORDER BY u.created_at`,
    );
    return res.json({ success: true, data: result.rows.map(publicUser) });
  });
  router.get('/internal/users/:id', async (req, res) => {
    if (!internalAllowed(req, env)) return internalDenied(res);
    const { id } = userIdParamSchema.parse(req.params);
    const user = await loadUserById(db, id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    return res.json({ success: true, data: publicUser(user) });
  });
  router.post('/internal/staff-logins', async (req, res) => {
    if (!internalAllowed(req, env)) return internalDenied(res);
    const input = createUserAdminSchema.parse(req.body);
    const groupId = typeof req.body?.groupId === 'string' ? req.body.groupId : null;
    if (groupId) {
      const group = await db.query<{ name: string }>('SELECT name FROM user_groups WHERE id=$1', [groupId]);
      if (!group.rows[0]) {
        return res.status(404).json({ success: false, message: 'User group was not found', code: 'GROUP_NOT_FOUND' });
      }
      if (group.rows[0].name === 'ADMIN' || group.rows[0].name === 'CUSTOMER') {
        return res.status(403).json({
          success: false,
          message: 'Staff logins cannot be assigned to ADMIN or CUSTOMER',
          code: 'STAFF_GROUP_REQUIRED',
        });
      }
    }
    const passwordHash = await bcrypt.hash(input.password, 12);
    const created = await db.transaction(async (client) => {
      const inserted = await client.query<UserRow>(
        `INSERT INTO users(email,display_name,password_hash,active) VALUES($1,$2,$3,$4)
         ON CONFLICT(email) DO NOTHING
         RETURNING id,email,phone,staff_code,account_status,mobile_verified,display_name,password_hash,active,created_at,
           ARRAY['STAFF']::text[] roles, NULL::uuid group_id, NULL::text group_name`,
        [input.email.toLowerCase(), input.displayName, passwordHash, input.active ?? true],
      );
      const user = inserted.rows[0];
      if (!user) return null;
      const staffGroup = groupId
        ? { id: groupId }
        : (await client.query<{ id: string }>("SELECT id FROM user_groups WHERE name='STAFF'")).rows[0];
      if (staffGroup) {
        await client.query(
          'INSERT INTO user_group_members(group_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
          [staffGroup.id, user.id],
        );
      }
      return user;
    });
    if (!created) {
      const existing = await db.query<UserRow>(
        `SELECT u.id,u.email,u.phone,u.staff_code,u.account_status,u.mobile_verified,u.display_name,u.password_hash,u.active,u.created_at,
         ${roleSql} roles,
         (SELECT m.group_id FROM user_group_members m WHERE m.user_id=u.id LIMIT 1) group_id,
         (SELECT g.name FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id LIMIT 1) group_name
         FROM users u
         LEFT JOIN user_group_members m ON m.user_id=u.id
         LEFT JOIN user_groups ug ON ug.id=m.group_id
         WHERE u.email=$1 GROUP BY u.id`,
        [input.email.toLowerCase()],
      );
      if (existing.rows[0]) {
        return res.status(200).json({ success: true, data: publicUser(existing.rows[0]), reused: true });
      }
      return res.status(409).json({
        success: false,
        message: 'Email is already registered',
        code: 'EMAIL_ALREADY_REGISTERED',
      });
    }
    const user = await loadUserById(db, created.id);
    return res.status(201).json({ success: true, data: publicUser(user ?? created) });
  });
  router.patch('/internal/users/:id/staff-code', async (req, res) => {
    if (!internalAllowed(req, env)) return internalDenied(res);
    const { id } = userIdParamSchema.parse(req.params);
    const input = setStaffCodeSchema.parse(req.body);
    const existing = await loadUserById(db, id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    const staffCode = input.staffCode.trim().toUpperCase();
    try {
      await db.query('UPDATE users SET staff_code=$2 WHERE id=$1', [id, staffCode]);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('users_staff_code_key')) {
        return res.status(409).json({ success: false, message: 'Staff ID is already in use', code: 'STAFF_CODE_TAKEN' });
      }
      throw error;
    }
    const user = await loadUserById(db, id);
    return res.json({ success: true, data: publicUser(user!) });
  });
  router.patch('/internal/users/:id', async (req, res) => {
    if (!internalAllowed(req, env)) return internalDenied(res);
    const { id } = userIdParamSchema.parse(req.params);
    const input = updateUserSchema.parse(req.body);
    const existing = await loadUserById(db, id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    const nextDisplayName = input.displayName ?? existing.display_name;
    const nextActive = input.active ?? existing.active;
    const passwordHash = input.password ? await bcrypt.hash(input.password, 12) : existing.password_hash;
    await db.query(
      'UPDATE users SET display_name=$2, active=$3, password_hash=$4 WHERE id=$1',
      [id, nextDisplayName, nextActive, passwordHash],
    );
    const user = await loadUserById(db, id);
    return res.json({ success: true, data: publicUser(user!) });
  });
  router.post('/auth/register', async (req, res) => {
    const input = registerUserSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(input.password, 12);
    const result = await db.query<UserRow>(
      `WITH new_user AS (
         INSERT INTO users(email,display_name,password_hash) VALUES($1,$2,$3)
         ON CONFLICT(email) DO NOTHING
         RETURNING id,email,phone,staff_code,account_status,mobile_verified,display_name,password_hash,active,created_at
       ), membership AS (
         INSERT INTO user_group_members(group_id,user_id)
         SELECT ug.id,nu.id FROM user_groups ug CROSS JOIN new_user nu
         WHERE ug.name='CUSTOMER'
       )
       SELECT nu.id,nu.email,nu.phone,nu.display_name,nu.password_hash,nu.active,nu.created_at,
         ARRAY['CUSTOMER']::text[] roles,
         (SELECT ug.id FROM user_groups ug WHERE ug.name='CUSTOMER') group_id,
         'CUSTOMER'::text group_name
       FROM new_user nu`,
      [input.email.toLowerCase(), input.displayName, passwordHash],
    );
    const user = result.rows[0];
    if (!user) {
      return res.status(409).json({
        success: false,
        message: 'Email is already registered',
        code: 'EMAIL_ALREADY_REGISTERED',
      });
    }
    res.status(201).json({ success: true, data: publicUser(user) });
  });
  router.post('/auth/login', async (req, res) => {
    const input = loginSchema.parse(req.body);
    const result = await db.query<UserRow>(
      `SELECT u.id,u.email,u.phone,u.staff_code,u.account_status,u.mobile_verified,u.display_name,u.password_hash,u.active,u.created_at,
       ${roleSql} roles,
       (SELECT m.group_id FROM user_group_members m WHERE m.user_id=u.id LIMIT 1) group_id,
       (SELECT g.name FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id LIMIT 1) group_name
       FROM users u LEFT JOIN user_group_members m ON m.user_id=u.id
       LEFT JOIN user_groups ug ON ug.id=m.group_id WHERE u.email=$1 GROUP BY u.id`,
      [input.email.toLowerCase()],
    );
    const user = result.rows[0];
    if (!user || !user.password_hash || !(await bcrypt.compare(input.password, user.password_hash))) {
      return res.status(401).json({ success: false, message: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
    }
    if (!user.active) {
      return res.status(403).json({ success: false, message: 'Account is inactive', code: 'ACCOUNT_INACTIVE' });
    }
    return res.json({ success: true, data: issueSession(user, env) });
  });
  router.post('/auth/staff-login', async (req, res) => {
    const input = staffLoginSchema.parse(req.body);
    const user = await loadUserByStaffCode(db, input.staffId);
    if (!user || !user.password_hash || !(await bcrypt.compare(input.password, user.password_hash))) {
      return res.status(401).json({ success: false, message: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
    }
    if (!user.active) {
      return res.status(403).json({ success: false, message: 'Account is inactive', code: 'ACCOUNT_INACTIVE' });
    }
    if (!user.roles.includes('STAFF') && !user.roles.includes('ADMIN')) {
      return res.status(403).json({ success: false, message: 'Staff ID is required', code: 'STAFF_LOGIN_REQUIRED' });
    }
    return res.json({ success: true, data: issueSession(user, env) });
  });
  router.post('/auth/otp/send', async (req, res) => {
    const input = otpSendSchema.parse(req.body);
    const phone = input.phone;
    const rateKey = `otp:rate:${phone}`;
    const attempts = await redis.incr(rateKey);
    if (attempts === 1) await redis.expire(rateKey, OTP_RATE_WINDOW_SECONDS);
    if (attempts > OTP_RATE_LIMIT) {
      return res.status(429).json({ success: false, message: 'Too many OTP requests. Try again later.', code: 'OTP_RATE_LIMITED' });
    }
    const existing = await loadUserByPhone(db, phone);
    if (!existing && !input.displayName) {
      return res.status(400).json({ success: false, message: 'Enter your name to create an account', code: 'NAME_REQUIRED' });
    }
    const otp = String(Math.floor(100000 + Math.random() * 900000));
    await redis.set(`otp:code:${phone}`, JSON.stringify({ otp, displayName: input.displayName ?? existing?.display_name ?? null }), OTP_TTL_SECONDS);
    console.log(`OTP for ${phone}: ${otp}`);
    return res.json({
      success: true,
      data: {
        sent: true,
        expiresIn: OTP_TTL_SECONDS,
        isNewUser: !existing,
        ...(env.DEV_SHOW_OTP === 'true' ? { otp } : {}),
      },
    });
  });
  router.post('/auth/otp/verify', async (req, res) => {
    const input = otpVerifySchema.parse(req.body);
    const stored = await readOtp(redis, input.phone);
    if (!stored || stored.otp !== input.otp) {
      return res.status(401).json({ success: false, message: 'Invalid or expired OTP', code: 'OTP_INVALID' });
    }
    let user = await loadUserByPhone(db, input.phone);
    if (!user) {
      const displayName = input.displayName ?? stored.displayName;
      if (!displayName) {
        return res.status(400).json({ success: false, message: 'Enter your name to create an account', code: 'NAME_REQUIRED' });
      }
      user = await createPhoneCustomer(db, input.phone, displayName);
    } else {
      const displayName = input.displayName ?? stored.displayName ?? user.display_name;
      await db.query(
        `UPDATE users SET account_status='REGISTERED', mobile_verified=true, display_name=$2 WHERE id=$1`,
        [user.id, displayName],
      );
      user = await loadUserByPhone(db, input.phone) ?? user;
    }
    if (!user.active) {
      return res.status(403).json({ success: false, message: 'Account is inactive', code: 'ACCOUNT_INACTIVE' });
    }
    await redis.del(`otp:code:${input.phone}`);
    return res.json({ success: true, data: issueSession(user, env) });
  });
  router.get('/auth/me', requireAuth, async (req, res) => {
    const auth = readAuthContext(req);
    const user = auth ? await loadUserById(db, auth.subject) : null;
    if (!user) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    return res.json({ success: true, data: publicUser(user) });
  });
  router.patch('/auth/me', requireAuth, async (req, res) => {
    const auth = readAuthContext(req);
    const existing = auth ? await loadUserById(db, auth.subject) : null;
    if (!existing) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    const input = customerProfileUpdateSchema.parse(req.body);
    const nextName = input.displayName ?? existing.display_name;
    const nextEmail = input.email === undefined ? existing.email : (input.email.trim() ? input.email.trim().toLowerCase() : null);
    let nextPhone = existing.phone;
    if (input.phone && input.phone !== existing.phone) {
      if (!input.otp) {
        return res.status(400).json({ success: false, message: 'Verify the new mobile number with OTP', code: 'OTP_REQUIRED' });
      }
      const stored = await readOtp(redis, input.phone);
      if (!stored || stored.otp !== input.otp) {
        return res.status(401).json({ success: false, message: 'Invalid or expired OTP', code: 'OTP_INVALID' });
      }
      const taken = await loadUserByPhone(db, input.phone);
      if (taken && taken.id !== existing.id) {
        return res.status(409).json({ success: false, message: 'Mobile number is already registered', code: 'PHONE_ALREADY_REGISTERED' });
      }
      nextPhone = input.phone;
      await redis.del(`otp:code:${input.phone}`);
    }
    if (existing.roles.includes('CUSTOMER') && !existing.roles.includes('ADMIN') && !existing.roles.includes('STAFF') && !nextPhone) {
      return res.status(400).json({ success: false, message: 'Mobile number is required', code: 'PHONE_REQUIRED' });
    }
    try {
      await db.query(
        'UPDATE users SET display_name=$2, email=$3, phone=$4 WHERE id=$1',
        [existing.id, nextName, nextEmail, nextPhone],
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('users_email_key') || message.includes('users_email')) {
        return res.status(409).json({ success: false, message: 'Email is already registered', code: 'EMAIL_ALREADY_REGISTERED' });
      }
      if (message.includes('users_phone_key')) {
        return res.status(409).json({ success: false, message: 'Mobile number is already registered', code: 'PHONE_ALREADY_REGISTERED' });
      }
      throw error;
    }
    const user = await loadUserById(db, existing.id);
    return res.json({ success: true, data: publicUser(user!) });
  });
  router.get('/customers/search', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const input = customerSearchQuerySchema.parse(req.query);
    const result = await db.query<UserRow>(
      `SELECT u.id,u.email,u.phone,u.staff_code,u.account_status,u.mobile_verified,u.display_name,u.password_hash,u.active,u.created_at,
       ${roleSql} roles,
       (SELECT m.group_id FROM user_group_members m WHERE m.user_id=u.id LIMIT 1) group_id,
       (SELECT g.name FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id LIMIT 1) group_name
       FROM users u
       LEFT JOIN user_group_members m ON m.user_id=u.id
       LEFT JOIN user_groups ug ON ug.id=m.group_id
       WHERE u.phone LIKE $1
       GROUP BY u.id
       ORDER BY u.phone
       LIMIT 8`,
      [`${input.q}%`],
    );
    const customers = result.rows.filter((user) => user.roles.includes('CUSTOMER') && !user.roles.includes('STAFF') && !user.roles.includes('ADMIN'));
    return res.json({ success: true, data: customers.map(publicUser) });
  });
  router.get('/customers/lookup', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const input = customerLookupQuerySchema.parse(req.query);
    const user = await loadUserByPhone(db, input.phone);
    if (!user) {
      return res.status(404).json({ success: false, message: 'No customer uses this mobile number', code: 'CUSTOMER_NOT_FOUND' });
    }
    if (!user.roles.includes('CUSTOMER') || user.roles.includes('STAFF') || user.roles.includes('ADMIN')) {
      return res.status(409).json({ success: false, message: 'This mobile number belongs to a staff account', code: 'STAFF_PHONE' });
    }
    return res.json({ success: true, data: publicUser(user) });
  });
  router.post('/customers/guest', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const input = createGuestCustomerSchema.parse(req.body);
    const existing = await loadUserByPhone(db, input.phone);
    if (existing) {
      if (!existing.roles.includes('CUSTOMER') || existing.roles.includes('STAFF') || existing.roles.includes('ADMIN')) {
        return res.status(409).json({ success: false, message: 'This mobile number belongs to a staff account', code: 'STAFF_PHONE' });
      }
      return res.json({ success: true, data: publicUser(existing) });
    }
    const created = await createGuestCustomer(db, input.phone, input.displayName);
    return res.status(201).json({ success: true, data: publicUser(created) });
  });
  router.get('/users', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    const result = await db.query<UserRow>(
      `SELECT u.id,u.email,u.phone,u.staff_code,u.account_status,u.mobile_verified,u.display_name,u.password_hash,u.active,u.created_at,
       ${roleSql} roles,
       (SELECT m.group_id FROM user_group_members m WHERE m.user_id=u.id LIMIT 1) group_id,
       (SELECT g.name FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id LIMIT 1) group_name
       FROM users u
       LEFT JOIN user_group_members m ON m.user_id=u.id
       LEFT JOIN user_groups ug ON ug.id=m.group_id
       GROUP BY u.id
       ORDER BY u.created_at DESC`,
    );
    res.json({ success: true, data: result.rows.map(publicUser) });
  });
  router.get('/users/:id', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const { id } = userIdParamSchema.parse(req.params);
    const user = await loadUserById(db, id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    return res.json({ success: true, data: publicUser(user) });
  });
  router.post('/users', requireAnyRole('ADMIN'), async (req, res) => {
    const input = createUserAdminSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(input.password, 12);
    const active = input.active ?? true;
    const result = await db.query<UserRow>(
      `INSERT INTO users(email,display_name,password_hash,active) VALUES($1,$2,$3,$4)
       ON CONFLICT(email) DO NOTHING
       RETURNING id,email,phone,staff_code,account_status,mobile_verified,display_name,password_hash,active,created_at,
         ARRAY['CUSTOMER']::text[] roles,
         NULL::uuid group_id,
         NULL::text group_name`,
      [input.email.toLowerCase(), input.displayName, passwordHash, active],
    );
    const user = result.rows[0];
    if (!user) {
      return res.status(409).json({
        success: false,
        message: 'Email is already registered',
        code: 'EMAIL_ALREADY_REGISTERED',
      });
    }
    return res.status(201).json({ success: true, data: publicUser(user) });
  });
  router.patch('/users/:id', requireAnyRole('ADMIN'), async (req, res) => {
    const { id } = userIdParamSchema.parse(req.params);
    const input = updateUserSchema.parse(req.body);
    const existing = await loadUserById(db, id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    const nextDisplayName = input.displayName ?? existing.display_name;
    const nextActive = input.active ?? existing.active;
    const passwordHash = input.password
      ? await bcrypt.hash(input.password, 12)
      : existing.password_hash;
    await db.query(
      `UPDATE users SET display_name=$2, active=$3, password_hash=$4 WHERE id=$1`,
      [id, nextDisplayName, nextActive, passwordHash],
    );
    const user = await loadUserById(db, id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    return res.json({ success: true, data: publicUser(user) });
  });
  router.put('/users/:id/group', requireAnyRole('ADMIN'), async (req, res) => {
    const { id } = userIdParamSchema.parse(req.params);
    const { groupId } = setUserGroupSchema.parse(req.body);
    const user = await loadUserById(db, id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    const outcome = await db.transaction(async (client) => {
      const group = await client.query<{ name: string }>(
        'SELECT name FROM user_groups WHERE id=$1',
        [groupId],
      );
      if (!group.rows[0]) return 'missing-group' as const;
      const adminGroup = await client.query<{ id: string }>(
        "SELECT id FROM user_groups WHERE name='ADMIN'",
      );
      const adminGroupId = adminGroup.rows[0]?.id;
      if (adminGroupId && user.group_id === adminGroupId && user.roles.includes('ADMIN')) {
        const count = await client.query<{ count: string }>(
          'SELECT count(*) count FROM user_group_members WHERE group_id=$1',
          [adminGroupId],
        );
        if (Number(count.rows[0]?.count ?? 0) <= 1 && groupId !== adminGroupId) {
          return 'last-admin' as const;
        }
      }
      await client.query('DELETE FROM user_group_members WHERE user_id=$1', [id]);
      await client.query(
        'INSERT INTO user_group_members(group_id,user_id) VALUES($1,$2)',
        [groupId, id],
      );
      return 'ok' as const;
    });
    if (outcome === 'missing-group') {
      return res.status(404).json({ success: false, message: 'User group was not found', code: 'GROUP_NOT_FOUND' });
    }
    if (outcome === 'last-admin') {
      return res.status(409).json({
        success: false,
        message: 'At least one administrator must remain',
        code: 'LAST_ADMIN_REQUIRED',
      });
    }
    const updated = await loadUserById(db, id);
    return res.json({ success: true, data: publicUser(updated!) });
  });
  router.delete('/users/:id', requireAnyRole('ADMIN'), async (req, res) => {
    const { id } = userIdParamSchema.parse(req.params);
    const user = await loadUserById(db, id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User was not found', code: 'USER_NOT_FOUND' });
    }
    const blocked = await db.transaction(async (client) => {
      const adminGroup = await client.query<{ id: string }>(
        "SELECT id FROM user_groups WHERE name='ADMIN'",
      );
      const adminGroupId = adminGroup.rows[0]?.id;
      if (!adminGroupId || !user.roles.includes('ADMIN')) return false;
      const member = await client.query(
        'SELECT 1 FROM user_group_members WHERE group_id=$1 AND user_id=$2',
        [adminGroupId, id],
      );
      if (!member.rowCount) return false;
      const count = await client.query<{ count: string }>(
        'SELECT count(*) count FROM user_group_members WHERE group_id=$1',
        [adminGroupId],
      );
      return Number(count.rows[0]?.count ?? 0) <= 1;
    });
    if (blocked) {
      return res.status(409).json({
        success: false,
        message: 'At least one administrator must remain',
        code: 'LAST_ADMIN_REQUIRED',
      });
    }
    await db.query('DELETE FROM users WHERE id=$1', [id]);
    return res.status(204).send();
  });
  router.get('/user-groups', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    const result = await db.query<GroupRow>(
      `SELECT ug.id,ug.name,ug.system_admin,ug.active,
       COALESCE(array_agg(m.user_id) FILTER (WHERE m.user_id IS NOT NULL), ARRAY[]::uuid[]) members
       FROM user_groups ug
       LEFT JOIN user_group_members m ON m.group_id=ug.id
       GROUP BY ug.id, ug.name, ug.system_admin, ug.active
       ORDER BY ug.name`,
    );
    res.json({ success: true, data: result.rows.map(publicGroup) });
  });
  router.post('/user-groups', requireAnyRole('ADMIN'), async (req, res) => {
    const input = createUserGroupSchema.parse(req.body);
    if (isReservedGroupName(input.name)) {
      return res.status(409).json({
        success: false,
        message: 'System role groups already exist and cannot be recreated',
        code: 'SYSTEM_GROUP_RESERVED',
      });
    }
    const result = await db.query<GroupRow>(
      `INSERT INTO user_groups(name, system_admin, active) VALUES($1,$2,$3)
       RETURNING id,name,system_admin,active,ARRAY[]::uuid[] members`,
      [input.name, input.systemAdmin ?? false, input.active ?? true],
    );
    const created = result.rows[0];
    if (!created) {
      return res.status(500).json({ success: false, message: 'Could not create user group', code: 'GROUP_CREATE_FAILED' });
    }
    return res.status(201).json({ success: true, data: publicGroup(created) });
  });
  router.patch('/user-groups/:groupId', requireAnyRole('ADMIN'), async (req, res) => {
    const { groupId } = userGroupIdParamSchema.parse(req.params);
    const input = updateUserGroupSchema.parse(req.body);
    const existing = await db.query<{ name: string; system_admin: boolean; active: boolean }>(
      'SELECT name, system_admin, active FROM user_groups WHERE id=$1',
      [groupId],
    );
    const current = existing.rows[0];
    if (!current) {
      return res.status(404).json({ success: false, message: 'User group was not found', code: 'GROUP_NOT_FOUND' });
    }
    if (input.name && input.name !== current.name) {
      const taken = await db.query<{ id: string }>(
        'SELECT id FROM user_groups WHERE upper(name)=upper($1) AND id<>$2',
        [input.name, groupId],
      );
      if (taken.rows[0]) {
        return res.status(409).json({
          success: false,
          message: 'A user group with this name already exists',
          code: 'GROUP_NAME_TAKEN',
        });
      }
    }
    const nextName = input.name ?? current.name;
    const nextSystemAdmin = input.systemAdmin ?? current.system_admin;
    const nextActive = input.active ?? current.active;
    const result = await db.query<GroupRow>(
      `UPDATE user_groups
       SET name=$2, system_admin=$3, active=$4
       WHERE id=$1
       RETURNING id,name,system_admin,active,ARRAY[]::uuid[] members`,
      [groupId, nextName, nextSystemAdmin, nextActive],
    );
    const row = result.rows[0];
    if (!row) {
      return res.status(404).json({ success: false, message: 'User group was not found', code: 'GROUP_NOT_FOUND' });
    }
    const members = await db.query<{ members: string[] }>(
      `SELECT COALESCE(array_agg(user_id) FILTER (WHERE user_id IS NOT NULL), ARRAY[]::uuid[]) members
       FROM user_group_members WHERE group_id=$1`,
      [groupId],
    );
    return res.json({
      success: true,
      data: publicGroup({ ...row, members: members.rows[0]?.members ?? [] }),
    });
  });
  router.delete('/user-groups/:groupId', requireAnyRole('ADMIN'), async (req, res) => {
    const { groupId } = userGroupIdParamSchema.parse(req.params);
    const existing = await db.query<{ name: string }>('SELECT name FROM user_groups WHERE id=$1', [groupId]);
    const current = existing.rows[0];
    if (!current) {
      return res.status(404).json({ success: false, message: 'User group was not found', code: 'GROUP_NOT_FOUND' });
    }
    if (isReservedGroupName(current.name)) {
      return res.status(409).json({
        success: false,
        message: 'System role groups cannot be deleted',
        code: 'SYSTEM_GROUP_PROTECTED',
      });
    }
    const members = await db.query<{ count: string }>(
      'SELECT count(*) count FROM user_group_members WHERE group_id=$1',
      [groupId],
    );
    if (Number(members.rows[0]?.count ?? 0) > 0) {
      return res.status(409).json({
        success: false,
        message: 'Cannot delete a user group that has assigned users',
        code: 'GROUP_HAS_MEMBERS',
      });
    }
    await db.query('DELETE FROM user_groups WHERE id=$1', [groupId]);
    return res.status(204).send();
  });
  router.post('/user-groups/:groupId/users/:userId', requireAnyRole('ADMIN'), async (req, res) => {
    const input = groupMembershipSchema.parse(req.params);
    await db.query(
      'INSERT INTO user_group_members(group_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
      [input.groupId, input.userId],
    );
    res.status(204).send();
  });
  router.delete('/user-groups/:groupId/users/:userId', requireAnyRole('ADMIN'), async (req, res) => {
    const input = groupMembershipSchema.parse(req.params);
    const removed = await db.transaction(async (client) => {
      const group = await client.query<{ name: string }>(
        'SELECT name FROM user_groups WHERE id=$1 FOR UPDATE',
        [input.groupId],
      );
      if (!group.rows[0]) return 'missing';
      const existing = await client.query(
        'SELECT 1 FROM user_group_members WHERE group_id=$1 AND user_id=$2',
        [input.groupId, input.userId],
      );
      if (!existing.rowCount) return 'missing';
      if (group.rows[0].name === 'ADMIN') {
        const count = await client.query<{ count: string }>(
          'SELECT count(*) count FROM user_group_members WHERE group_id=$1',
          [input.groupId],
        );
        if (Number(count.rows[0]?.count ?? 0) <= 1) return 'last-admin';
      }
      await client.query(
        'DELETE FROM user_group_members WHERE group_id=$1 AND user_id=$2',
        [input.groupId, input.userId],
      );
      return 'removed';
    });
    if (removed === 'last-admin') {
      return res.status(409).json({
        success: false,
        message: 'At least one administrator must remain',
        code: 'LAST_ADMIN_REQUIRED',
      });
    }
    if (removed === 'missing') {
      return res.status(404).json({
        success: false,
        message: 'Group membership was not found',
        code: 'MEMBERSHIP_NOT_FOUND',
      });
    }
    return res.status(204).send();
  });
  return router;
}

function internalAllowed(req: { header: (name: string) => string | undefined }, env: Env): boolean {
  return req.header('x-internal-token') === env.INTERNAL_SERVICE_TOKEN;
}

function internalDenied(res: { status: (code: number) => { json: (body: unknown) => unknown } }) {
  return res.status(403).json({
    success: false,
    message: 'Internal service token is required',
    code: 'INTERNAL_TOKEN_REQUIRED',
  });
}

function publicUser(row: UserRow) {
  return {
    id: row.id,
    email: row.email,
    phone: row.phone,
    staffCode: row.staff_code ?? null,
    accountStatus: row.account_status ?? 'REGISTERED',
    mobileVerified: Boolean(row.mobile_verified),
    displayName: row.display_name,
    roles: row.roles,
    active: row.active,
    groupId: row.group_id,
    groupName: row.group_name,
    createdAt: row.created_at.toISOString(),
  };
}

function issueSession(user: UserRow, env: Env) {
  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  };
  const token = jwt.sign(
    { sub: user.id, roles: user.roles, ...(user.email ? { email: user.email } : {}) },
    env.JWT_SECRET,
    options,
  );
  return { token, user: publicUser(user) };
}

async function loadUserByStaffCode(db: Postgres, staffId: string): Promise<UserRow | null> {
  const result = await db.query<UserRow>(
    `SELECT u.id,u.email,u.phone,u.staff_code,u.account_status,u.mobile_verified,u.display_name,u.password_hash,u.active,u.created_at,
     ${roleSql} roles,
     (SELECT m.group_id FROM user_group_members m WHERE m.user_id=u.id LIMIT 1) group_id,
     (SELECT g.name FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id LIMIT 1) group_name
     FROM users u
     LEFT JOIN user_group_members m ON m.user_id=u.id
     LEFT JOIN user_groups ug ON ug.id=m.group_id
     WHERE upper(u.staff_code)=upper($1)
     GROUP BY u.id`,
    [staffId.trim()],
  );
  return result.rows[0] ?? null;
}

async function loadUserByPhone(db: Postgres, phone: string): Promise<UserRow | null> {
  const result = await db.query<UserRow>(
    `SELECT u.id,u.email,u.phone,u.staff_code,u.account_status,u.mobile_verified,u.display_name,u.password_hash,u.active,u.created_at,
     ${roleSql} roles,
     (SELECT m.group_id FROM user_group_members m WHERE m.user_id=u.id LIMIT 1) group_id,
     (SELECT g.name FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id LIMIT 1) group_name
     FROM users u
     LEFT JOIN user_group_members m ON m.user_id=u.id
     LEFT JOIN user_groups ug ON ug.id=m.group_id
     WHERE u.phone=$1
     GROUP BY u.id`,
    [phone],
  );
  return result.rows[0] ?? null;
}

async function createPhoneCustomer(db: Postgres, phone: string, displayName: string): Promise<UserRow> {
  const result = await db.query<UserRow>(
    `WITH new_user AS (
       INSERT INTO users(phone,display_name,account_status,mobile_verified) VALUES($1,$2,'REGISTERED',true)
       ON CONFLICT (phone) WHERE phone IS NOT NULL DO NOTHING
       RETURNING id,email,phone,staff_code,account_status,mobile_verified,display_name,password_hash,active,created_at
     ), membership AS (
       INSERT INTO user_group_members(group_id,user_id)
       SELECT ug.id,nu.id FROM user_groups ug CROSS JOIN new_user nu
       WHERE ug.name='CUSTOMER'
     )
     SELECT nu.id,nu.email,nu.phone,nu.staff_code,nu.account_status,nu.mobile_verified,nu.display_name,nu.password_hash,nu.active,nu.created_at,
       ARRAY['CUSTOMER']::text[] roles,
       (SELECT ug.id FROM user_groups ug WHERE ug.name='CUSTOMER') group_id,
       'CUSTOMER'::text group_name
     FROM new_user nu`,
    [phone, displayName],
  );
  const user = result.rows[0];
  if (!user) {
    const existing = await loadUserByPhone(db, phone);
    if (existing) return existing;
    throw new Error('Could not create customer');
  }
  return user;
}

async function createGuestCustomer(db: Postgres, phone: string, displayName: string): Promise<UserRow> {
  const result = await db.query<UserRow>(
    `WITH new_user AS (
       INSERT INTO users(phone,display_name,account_status,mobile_verified) VALUES($1,$2,'GUEST',false)
       ON CONFLICT (phone) WHERE phone IS NOT NULL DO NOTHING
       RETURNING id,email,phone,staff_code,account_status,mobile_verified,display_name,password_hash,active,created_at
     ), membership AS (
       INSERT INTO user_group_members(group_id,user_id)
       SELECT ug.id,nu.id FROM user_groups ug CROSS JOIN new_user nu
       WHERE ug.name='CUSTOMER'
     )
     SELECT nu.id,nu.email,nu.phone,nu.staff_code,nu.account_status,nu.mobile_verified,nu.display_name,nu.password_hash,nu.active,nu.created_at,
       ARRAY['CUSTOMER']::text[] roles,
       (SELECT ug.id FROM user_groups ug WHERE ug.name='CUSTOMER') group_id,
       'CUSTOMER'::text group_name
     FROM new_user nu`,
    [phone, displayName],
  );
  const user = result.rows[0];
  if (!user) {
    const existing = await loadUserByPhone(db, phone);
    if (existing) return existing;
    throw new Error('Could not create guest customer');
  }
  return user;
}

async function readOtp(redis: OtpStore, phone: string): Promise<{ otp: string; displayName: string | null } | null> {
  const raw = await redis.get(`otp:code:${phone}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { otp: string; displayName: string | null };
  } catch {
    return null;
  }
}

function publicGroup(row: GroupRow) {
  return {
    id: row.id,
    name: row.name,
    systemAdmin: row.system_admin,
    active: row.active,
    members: row.members ?? [],
  };
}
