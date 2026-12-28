import { Router, type Request, type Response } from 'express';
import {
  applyStaffRangeSchema,
  applyStaffWeekSchema,
  updateStaffRangeSchema,
  copyStaffWeekSchema,
  createStaffProfileSchema,
  createStaffShiftSchema,
  staffDefaultShiftSchema,
  staffAttendanceCorrectionSchema,
  staffDecisionSchema,
  staffLeaveRequestSchema,
  staffPhotoSchema,
  staffShiftTemplateSchema,
  staffSwapRequestSchema,
  staffTaskSchema,
  staffTaskStatusSchema,
  staffVenueAssignmentSchema,
  updateStaffProfileSchema,
} from '@arcade/contracts';
import { readAuthContext, requireAnyRole, requireAuth } from '@arcade/service-auth';
import { getVenue, getVenueHours, listVenues } from '../adapters/catalog';
import { createStaffLogin, getIdentityUser, getStaffAccess, listAdminUsers, listStaffUsers, setStaffCode, updateIdentityUser } from '../adapters/identity';
import { storeStaffPhoto } from '../adapters/photo';
import { Postgres } from '../adapters/postgres';
import { env } from '../config/env';
import {
  canCheckIn,
  clockTime,
  combineDateTime,
  employeeCode,
  exceedsDailyHours,
  hoursBetween,
  isLate,
  isoDate,
  overlaps,
} from '../domain/rules';
import { StaffError } from '../http/app';

type ProfileRow = {
  id: string;
  user_id: string;
  employee_code: string;
  display_name: string;
  email: string;
  phone: string | null;
  photo_url: string | null;
  designation: string;
  department: string;
  joining_date: Date | string;
  status: 'ACTIVE' | 'INACTIVE';
  created_at: Date;
  updated_at: Date;
};

export function staffRoutes(db: Postgres): Router {
  const router = Router();
  const staff = [requireAuth, requireAnyRole('ADMIN', 'STAFF')] as const;

  router.get('/internal/venue-scope/:userId', async (req, res) => {
    if (req.header('x-internal-token') !== env.INTERNAL_SERVICE_TOKEN) {
      return res.status(403).json({ success: false, message: 'Internal service token is required', code: 'INTERNAL_TOKEN_REQUIRED' });
    }
    const profile = await profileByUser(db, String(req.params.userId));
    if (!profile || profile.status !== 'ACTIVE') {
      return res.json({ success: true, data: { admin: false, venueIds: [], manager: false } });
    }
    const venueIds = await openVenueIds(db, profile.id);
    return res.json({
      success: true,
      data: {
        admin: profile.designation === 'Admin',
        manager: profile.designation === 'Venue Manager' || profile.designation === 'Admin',
        venueIds,
      },
    });
  });

  router.get('/venues', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const venues = await listVenues();
    const visible = actor.admin ? venues : venues.filter((venue) => actor.venueIds.includes(venue.id));
    res.json({ success: true, data: visible });
  });

  router.get('/dashboard', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    requireManager(actor);
    const venueIds = actor.admin ? null : actor.venueIds;
    const today = todayIso();
    const stats = await db.query<{
      active_staff: string;
      on_shift: string;
      absent: string;
      late: string;
      on_leave: string;
      available: string;
      pending_corrections: string;
      pending_swaps: string;
      pending_leave: string;
      pending_tasks: string;
    }>(
      `SELECT
         (SELECT count(*) FROM staff_profiles p WHERE p.status='ACTIVE' AND ($2::uuid[] IS NULL OR EXISTS (
            SELECT 1 FROM staff_venue_assignments a WHERE a.staff_id=p.id AND a.ended_at IS NULL AND a.venue_id = ANY($2)
         ))) active_staff,
         (SELECT count(*) FROM staff_shifts s WHERE s.work_date=$1 AND s.status='PUBLISHED' AND ($2::uuid[] IS NULL OR s.venue_id = ANY($2))) on_shift,
         (SELECT count(*) FROM staff_shifts s
            WHERE s.work_date=$1 AND s.status='PUBLISHED'
              AND s.start_time < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::time
              AND ($2::uuid[] IS NULL OR s.venue_id = ANY($2))
              AND NOT EXISTS (SELECT 1 FROM staff_attendance a WHERE a.shift_id=s.id AND a.check_in_at IS NOT NULL)) absent,
         (SELECT count(*) FROM staff_attendance a WHERE a.late AND ($2::uuid[] IS NULL OR a.venue_id = ANY($2))) late,
         (SELECT count(*) FROM staff_leave_requests l WHERE l.status='APPROVED' AND l.start_date<=$1 AND l.end_date>=$1 AND ($2::uuid[] IS NULL OR l.venue_id = ANY($2))) on_leave,
         (SELECT count(*) FROM staff_profiles p
            WHERE p.status='ACTIVE'
              AND ($2::uuid[] IS NULL OR EXISTS (
                SELECT 1 FROM staff_venue_assignments a WHERE a.staff_id=p.id AND a.ended_at IS NULL AND a.venue_id = ANY($2)
              ))
              AND NOT EXISTS (
                SELECT 1 FROM staff_leave_requests l
                WHERE l.staff_id=p.id AND l.status='APPROVED' AND l.start_date<=$1 AND l.end_date>=$1
              )) available,
         (SELECT count(*) FROM staff_attendance_corrections c WHERE c.status='PENDING' AND ($2::uuid[] IS NULL OR c.venue_id = ANY($2))) pending_corrections,
         (SELECT count(*) FROM staff_shift_swaps s WHERE s.status='PENDING' AND ($2::uuid[] IS NULL OR s.venue_id = ANY($2))) pending_swaps,
         (SELECT count(*) FROM staff_leave_requests l WHERE l.status='PENDING' AND ($2::uuid[] IS NULL OR l.venue_id = ANY($2))) pending_leave,
         (SELECT count(*) FROM staff_tasks t WHERE t.status IN ('OPEN','IN_PROGRESS') AND ($2::uuid[] IS NULL OR t.venue_id = ANY($2))) pending_tasks`,
      [today, venueIds],
    );
    const upcoming = await db.query(
      `SELECT s.*, p.display_name, p.employee_code
       FROM staff_shifts s JOIN staff_profiles p ON p.id=s.staff_id
       WHERE s.status='PUBLISHED' AND s.work_date>=$1 AND ($2::uuid[] IS NULL OR s.venue_id = ANY($2))
       ORDER BY s.work_date, s.start_time LIMIT 20`,
      [today, venueIds],
    );
    res.json({ success: true, data: { stats: stats.rows[0], upcoming: upcoming.rows } });
  });

  router.get('/audit', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const rows = await db.query(
      `SELECT * FROM staff_audit_events
       WHERE $1::uuid[] IS NULL OR venue_id = ANY($1) OR venue_id IS NULL
       ORDER BY created_at DESC LIMIT 200`,
      [actor.admin ? null : actor.venueIds],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.get('/me', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    if (!actor.profile) throw new StaffError(404, 'STAFF_PROFILE_REQUIRED', 'Staff profile was not found');
    res.json({ success: true, data: await publicProfile(db, actor.profile, actor.admin || actor.manager) });
  });

  router.get('/colleagues', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const rows = await db.query<{ id: string; employee_code: string; display_name: string }>(
      `SELECT p.id, p.employee_code, p.display_name
       FROM staff_profiles p
       WHERE p.status='ACTIVE'
         AND ($1::uuid IS NULL OR p.id <> $1)
         AND (
           $2::boolean
           OR EXISTS (
             SELECT 1 FROM staff_venue_assignments a
             WHERE a.staff_id=p.id AND a.ended_at IS NULL AND a.venue_id = ANY($3)
           )
         )
       ORDER BY p.employee_code`,
      [actor.profile?.id ?? null, actor.admin, actor.venueIds],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.get('/profiles', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    requireManager(actor);
    const rows = await db.query<ProfileRow>('SELECT * FROM staff_profiles ORDER BY employee_code');
    const visible = [];
    for (const row of rows.rows) {
      const venues = await openVenueIds(db, row.id);
      if (actor.admin || venues.some((id) => actor.venueIds.includes(id)) || row.user_id === actor.userId) {
        visible.push(await publicProfile(db, row, actor.admin || actor.manager));
      }
    }
    res.json({ success: true, data: visible });
  });

  router.get('/profiles/:id', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const profile = await loadProfile(db, String(req.params.id));
    await assertCanSeeProfile(db, actor, profile);
    res.json({ success: true, data: await publicProfile(db, profile, actor.admin || actor.manager || profile.user_id === actor.userId) });
  });

  router.post('/profiles', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Only Admin or Venue Managers can create staff');
    const input = createStaffProfileSchema.parse(req.body);
    if (!input.photoUrl && !req.body?.photo) {
      throw new StaffError(400, 'PHOTO_REQUIRED', 'Staff photo is required');
    }
    const venueIds = [input.primaryVenueId, ...(input.secondaryVenueIds ?? [])].filter(Boolean) as string[];
    for (const venueId of venueIds) await assertVenueAccess(actor, venueId);
    if (!actor.admin && venueIds.length === 0) {
      throw new StaffError(400, 'VENUE_REQUIRED', 'Venue Managers must assign an authorized venue');
    }
    let userId = input.userId;
    let displayName = input.displayName;
    let email = input.email;
    if (!userId) {
      if (!input.email || !input.password || !input.displayName) {
        throw new StaffError(400, 'LOGIN_REQUIRED', 'Email, password, and name are required to create a staff login');
      }
      const created = await createStaffLogin({
        email: input.email,
        password: input.password,
        displayName: input.displayName,
        groupId: input.groupId,
      });
      userId = created.id;
      displayName = created.displayName;
      email = created.email ?? '';
    } else {
      const user = await getIdentityUser(userId);
      displayName = user.displayName;
      email = user.email ?? '';
    }
    const existing = await profileByUser(db, userId);
    if (existing) throw new StaffError(409, 'STAFF_PROFILE_EXISTS', 'This login already has a staff profile');
    const photoUrl = input.photoUrl ?? (req.body?.photo ? await storeStaffPhoto(req.body.photo.contentType, req.body.photo.dataBase64) : null);
    if (!photoUrl) throw new StaffError(400, 'PHOTO_REQUIRED', 'Staff photo is required');
    const profile = await db.transaction(async (client) => {
      const seq = await client.query<{ n: string }>("SELECT nextval('staff_employee_id_seq')::text n");
      const code = employeeCode(Number(seq.rows[0]?.n ?? 1));
      const inserted = await client.query<ProfileRow>(
        `INSERT INTO staff_profiles(user_id, employee_code, display_name, email, phone, photo_url, designation, department, joining_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [userId, code, displayName, email, input.phone ?? null, photoUrl, input.designation, input.department, input.joiningDate],
      );
      const row = inserted.rows[0]!;
      await client.query(
        `INSERT INTO staff_profile_history(staff_id, actor_id, action, after_data) VALUES ($1,$2,'CREATE',$3)`,
        [row.id, actor.userId, row],
      );
      return row;
    });
    if (input.primaryVenueId) {
      await replaceAssignments(db, profile.id, input.primaryVenueId, input.secondaryVenueIds ?? [], actor.userId);
    }
    await setStaffCode(profile.user_id, profile.employee_code);
    await audit(db, actor.userId, 'PROFILE_CREATE', 'profile', profile.id, input.primaryVenueId ?? null, { employeeCode: profile.employee_code });
    res.status(201).json({ success: true, data: await publicProfile(db, profile, true) });
  });

  router.patch('/profiles/:id', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    const profile = await loadProfile(db, String(req.params.id));
    await assertCanManageProfile(db, actor, profile);
    const input = updateStaffProfileSchema.parse(req.body);
    const next = {
      phone: input.phone === undefined ? profile.phone : input.phone,
      photo_url: input.photoUrl === undefined ? profile.photo_url : input.photoUrl,
      designation: input.designation ?? profile.designation,
      department: input.department ?? profile.department,
      joining_date: input.joiningDate ?? isoDate(profile.joining_date),
      display_name: input.displayName ?? profile.display_name,
      status: input.status ?? profile.status,
    };
    if (input.displayName || input.status) {
      await updateIdentityUser(profile.user_id, {
        displayName: next.display_name,
        active: next.status === 'ACTIVE',
      });
    }
    const updated = await db.query<ProfileRow>(
      `UPDATE staff_profiles SET phone=$2, photo_url=$3, designation=$4, department=$5, joining_date=$6,
         display_name=$7, status=$8, updated_at=now() WHERE id=$1 RETURNING *`,
      [profile.id, next.phone, next.photo_url, next.designation, next.department, next.joining_date, next.display_name, next.status],
    );
    await db.query(
      `INSERT INTO staff_profile_history(staff_id, actor_id, action, before_data, after_data) VALUES ($1,$2,'UPDATE',$3,$4)`,
      [profile.id, actor.userId, profile, updated.rows[0]],
    );
    await audit(db, actor.userId, 'PROFILE_UPDATE', 'profile', profile.id, null, input);
    res.json({ success: true, data: await publicProfile(db, updated.rows[0]!, true) });
  });

  router.post('/profiles/:id/photo', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const profile = await loadProfile(db, String(req.params.id));
    if (profile.user_id !== actor.userId) await assertCanManageProfile(db, actor, profile);
    const input = staffPhotoSchema.parse(req.body);
    const photoUrl = await storeStaffPhoto(input.contentType, input.dataBase64);
    const updated = await db.query<ProfileRow>(
      'UPDATE staff_profiles SET photo_url=$2, updated_at=now() WHERE id=$1 RETURNING *',
      [profile.id, photoUrl],
    );
    res.json({ success: true, data: await publicProfile(db, updated.rows[0]!, true) });
  });

  router.post('/profiles/:id/deactivate', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    const profile = await loadProfile(db, String(req.params.id));
    await assertCanManageProfile(db, actor, profile);
    await updateIdentityUser(profile.user_id, { active: false });
    const updated = await db.query<ProfileRow>(
      `UPDATE staff_profiles SET status='INACTIVE', updated_at=now() WHERE id=$1 RETURNING *`,
      [profile.id],
    );
    await db.query(
      `INSERT INTO staff_profile_history(staff_id, actor_id, action, before_data, after_data) VALUES ($1,$2,'DEACTIVATE',$3,$4)`,
      [profile.id, actor.userId, profile, updated.rows[0]],
    );
    await audit(db, actor.userId, 'PROFILE_DEACTIVATE', 'profile', profile.id, null, {});
    res.json({ success: true, data: await publicProfile(db, updated.rows[0]!, true) });
  });

  router.get('/assignments', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    requireManager(actor);
    const rows = await db.query(
      `SELECT a.*, p.display_name, p.employee_code
       FROM staff_venue_assignments a
       JOIN staff_profiles p ON p.id=a.staff_id
       WHERE a.ended_at IS NULL AND ($1::uuid[] IS NULL OR a.venue_id = ANY($1))
       ORDER BY p.employee_code, a.is_primary DESC`,
      [actor.admin ? null : actor.venueIds],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.put('/assignments', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    const input = staffVenueAssignmentSchema.parse(req.body);
    const profile = await loadProfile(db, input.staffId);
    await assertCanManageProfile(db, actor, profile);
    await assertVenueAccess(actor, input.primaryVenueId);
    for (const venueId of input.secondaryVenueIds) await assertVenueAccess(actor, venueId);
    await replaceAssignments(db, profile.id, input.primaryVenueId, input.secondaryVenueIds, actor.userId);
    res.json({ success: true, data: await publicProfile(db, profile, true) });
  });

  router.get('/shift-templates', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    requireManager(actor);
    const venueId = typeof req.query.venueId === 'string' ? req.query.venueId : null;
    if (venueId) {
      await assertVenueAccess(actor, venueId);
      await ensureDefaultTemplates(db, venueId);
    }
    const rows = await db.query(
      `SELECT * FROM staff_shift_templates WHERE active AND ($1::uuid IS NULL OR venue_id=$1)
         AND ($2::uuid[] IS NULL OR venue_id = ANY($2)) ORDER BY name`,
      [venueId, actor.admin ? null : actor.venueIds],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.post('/shift-templates', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const input = staffShiftTemplateSchema.parse(req.body);
    await assertVenueAccess(actor, input.venueId);
    const created = await db.query(
      `INSERT INTO staff_shift_templates(venue_id, name, start_time, end_time) VALUES ($1,$2,$3,$4) RETURNING *`,
      [input.venueId, input.name, input.startTime, input.endTime],
    );
    res.status(201).json({ success: true, data: created.rows[0] });
  });

  router.get('/default-shifts', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    requireManager(actor);
    const rows = await db.query(
      `SELECT d.*, p.display_name, p.employee_code
       FROM staff_default_shifts d
       JOIN staff_profiles p ON p.id=d.staff_id
       WHERE ($1::uuid[] IS NULL OR d.venue_id = ANY($1))
       ORDER BY p.employee_code`,
      [actor.admin ? null : actor.venueIds],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.put('/default-shifts', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const input = staffDefaultShiftSchema.parse(req.body);
    const profile = await loadProfile(db, input.staffId);
    await assertCanManageProfile(db, actor, profile);
    await assertVenueAccess(actor, input.venueId);
    if (hoursBetween(input.startTime, input.endTime) <= 0) throw new StaffError(400, 'SHIFT_TIME_INVALID', 'Shift end must be after start');
    const saved = await db.query(
      `INSERT INTO staff_default_shifts(staff_id, venue_id, start_time, end_time)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (staff_id) DO UPDATE SET venue_id=$2, start_time=$3, end_time=$4, updated_at=now()
       RETURNING *`,
      [input.staffId, input.venueId, input.startTime, input.endTime],
    );
    const row = saved.rows[0];
    if (!row) throw new StaffError(500, 'DEFAULT_SHIFT_SAVE_FAILED', 'Default shift could not be saved');
    await audit(db, actor.userId, 'DEFAULT_SHIFT', 'shift', row.id, input.venueId, input);
    res.json({ success: true, data: row });
  });

  router.post('/shifts/apply-week', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const input = applyStaffWeekSchema.parse(req.body);
    await assertVenueAccess(actor, input.venueId);
    const fallback = (await db.query<{ start_time: string; end_time: string; venue_id: string }>(
      'SELECT start_time, end_time, venue_id FROM staff_default_shifts WHERE staff_id=$1',
      [input.staffId],
    )).rows[0];
    const startTime = input.startTime ?? (fallback ? clockTime(fallback.start_time) : null);
    const endTime = input.endTime ?? (fallback ? clockTime(fallback.end_time) : null);
    if (!startTime || !endTime) throw new StaffError(400, 'DEFAULT_SHIFT_REQUIRED', 'Set a default shift or enter times for this week');
    const created = [];
    const skipped = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const workDate = addDays(input.weekStart, offset);
      const existing = await db.query(
        `SELECT 1 FROM staff_shifts WHERE staff_id=$1 AND work_date=$2 AND status='PUBLISHED' LIMIT 1`,
        [input.staffId, workDate],
      );
      if (existing.rowCount) {
        skipped.push({ workDate, reason: 'Shift already published' });
        continue;
      }
      try {
        created.push(await saveShift(db, actor, {
          staffId: input.staffId,
          venueId: input.venueId,
          workDate,
          startTime,
          endTime,
        }));
      } catch (error) {
        skipped.push({ workDate, reason: error instanceof StaffError ? error.message : 'Could not publish shift' });
      }
    }
    res.status(201).json({ success: true, data: { created, skipped } });
  });

  router.post('/shifts/apply-range', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const input = applyStaffRangeSchema.parse(req.body);
    await assertVenueAccess(actor, input.venueId);
    if (input.toDate < input.fromDate) throw new StaffError(400, 'SHIFT_RANGE_INVALID', 'To date must be on or after from date');
    const span = daysBetween(input.fromDate, input.toDate);
    if (span > 30) throw new StaffError(400, 'SHIFT_RANGE_INVALID', 'Custom week cannot be longer than 31 days');
    let startTime = input.startTime;
    let endTime = input.endTime;
    if (input.templateId) {
      const template = (await db.query<{ start_time: string; end_time: string }>(
        'SELECT start_time, end_time FROM staff_shift_templates WHERE id=$1 AND venue_id=$2 AND active=true',
        [input.templateId, input.venueId],
      )).rows[0];
      if (!template) throw new StaffError(404, 'SHIFT_TEMPLATE_NOT_FOUND', 'Shift template was not found');
      startTime = clockTime(template.start_time);
      endTime = clockTime(template.end_time);
    }
    const created = [];
    const skipped = [];
    for (let offset = 0; offset <= span; offset += 1) {
      const workDate = addDays(input.fromDate, offset);
      const existing = await db.query(
        `SELECT 1 FROM staff_shifts WHERE staff_id=$1 AND work_date=$2 AND status='PUBLISHED' LIMIT 1`,
        [input.staffId, workDate],
      );
      if (existing.rowCount) {
        skipped.push({ workDate, reason: 'Shift already published' });
        continue;
      }
      try {
        created.push(await saveShift(db, actor, {
          staffId: input.staffId,
          venueId: input.venueId,
          workDate,
          startTime,
          endTime,
          templateId: input.templateId,
        }));
      } catch (error) {
        skipped.push({ workDate, reason: error instanceof StaffError ? error.message : 'Could not publish shift' });
      }
    }
    if (created.length === 0) {
      throw new StaffError(409, 'SHIFT_RANGE_EMPTY', skipped[0]?.reason ?? 'No shifts could be published for this range');
    }
    res.status(201).json({ success: true, data: { created, skipped } });
  });

  router.post('/shifts/update-range', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const input = updateStaffRangeSchema.parse(req.body);
    await assertVenueAccess(actor, input.venueId);
    if (input.toDate < input.fromDate) throw new StaffError(400, 'SHIFT_RANGE_INVALID', 'To date must be on or after from date');
    const span = daysBetween(input.fromDate, input.toDate);
    if (span > 30) throw new StaffError(400, 'SHIFT_RANGE_INVALID', 'Custom week cannot be longer than 31 days');
    let startTime = input.startTime;
    let endTime = input.endTime;
    if (input.templateId) {
      const template = (await db.query<{ start_time: string; end_time: string }>(
        'SELECT start_time, end_time FROM staff_shift_templates WHERE id=$1 AND venue_id=$2 AND active=true',
        [input.templateId, input.venueId],
      )).rows[0];
      if (!template) throw new StaffError(404, 'SHIFT_TEMPLATE_NOT_FOUND', 'Shift template was not found');
      startTime = clockTime(template.start_time);
      endTime = clockTime(template.end_time);
    }
    const existing = await db.query<{ id: string; venue_id: string; work_date: Date | string; status: string }>(
      `SELECT id, venue_id, work_date, status FROM staff_shifts WHERE id = ANY($1::uuid[])`,
      [input.shiftIds],
    );
    if (existing.rowCount !== input.shiftIds.length) throw new StaffError(404, 'SHIFT_NOT_FOUND', 'Shift was not found');
    for (const row of existing.rows) {
      if (row.status !== 'PUBLISHED') throw new StaffError(409, 'SHIFT_NOT_PUBLISHED', 'Only published shifts can be edited');
      await assertVenueAccess(actor, row.venue_id);
    }
    const byDate = new Map(existing.rows.map((row) => [isoDate(row.work_date), row]));
    const updated = [];
    const created = [];
    const cancelled = [];
    for (let offset = 0; offset <= span; offset += 1) {
      const workDate = addDays(input.fromDate, offset);
      const current = byDate.get(workDate);
      const saved = await saveShift(db, actor, {
        staffId: input.staffId,
        venueId: input.venueId,
        workDate,
        startTime,
        endTime,
        templateId: input.templateId,
      }, current?.id);
      if (current) {
        updated.push(saved);
        byDate.delete(workDate);
      } else {
        created.push(saved);
      }
    }
    for (const row of byDate.values()) {
      const cancelledRow = await db.query(
        `UPDATE staff_shifts SET status='CANCELLED', updated_at=now() WHERE id=$1 RETURNING *`,
        [row.id],
      );
      await db.query(
        `INSERT INTO staff_shift_history(shift_id, actor_id, action, before_data, after_data) VALUES ($1,$2,'CANCEL',$3,$4)`,
        [row.id, actor.userId, row, cancelledRow.rows[0]],
      );
      cancelled.push(cancelledRow.rows[0]);
    }
    res.json({ success: true, data: { updated, created, cancelled } });
  });

  router.get('/shifts', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const mine = req.query.mine === 'true' || (!actor.admin && !actor.manager);
    const rows = await db.query(
      `SELECT s.*, p.display_name, p.employee_code
       FROM staff_shifts s JOIN staff_profiles p ON p.id=s.staff_id
       WHERE s.status='PUBLISHED'
         AND ($1::uuid IS NULL OR s.staff_id=$1)
         AND ($2::uuid[] IS NULL OR s.venue_id = ANY($2) OR s.staff_id=$3)
       ORDER BY s.work_date, s.start_time`,
      [mine ? actor.profile?.id ?? '00000000-0000-4000-8000-000000000000' : null, actor.admin ? null : actor.venueIds, actor.profile?.id ?? null],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.post('/shifts', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const input = createStaffShiftSchema.parse(req.body);
    const created = await saveShift(db, actor, input);
    res.status(201).json({ success: true, data: created });
  });

  router.patch('/shifts/:id', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const existing = await loadShift(db, String(req.params.id));
    await assertVenueAccess(actor, existing.venue_id);
    const input = createStaffShiftSchema.parse({
      staffId: req.body.staffId ?? existing.staff_id,
      venueId: req.body.venueId ?? existing.venue_id,
      workDate: req.body.workDate ?? isoDate(existing.work_date),
      startTime: req.body.startTime ?? clockTime(existing.start_time),
      endTime: req.body.endTime ?? clockTime(existing.end_time),
      templateId: req.body.templateId ?? existing.template_id ?? undefined,
      notes: req.body.notes ?? existing.notes ?? undefined,
    });
    const updated = await saveShift(db, actor, input, existing.id);
    res.json({ success: true, data: updated });
  });

  router.post('/shifts/:id/cancel', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    const existing = await loadShift(db, String(req.params.id));
    await assertVenueAccess(actor, existing.venue_id);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const updated = await db.query(
      `UPDATE staff_shifts SET status='CANCELLED', updated_at=now() WHERE id=$1 RETURNING *`,
      [existing.id],
    );
    await db.query(
      `INSERT INTO staff_shift_history(shift_id, actor_id, action, before_data, after_data) VALUES ($1,$2,'CANCEL',$3,$4)`,
      [existing.id, actor.userId, existing, updated.rows[0]],
    );
    res.json({ success: true, data: updated.rows[0] });
  });

  router.post('/shifts/copy-week', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const input = copyStaffWeekSchema.parse(req.body);
    await assertVenueAccess(actor, input.venueId);
    const source = await db.query<{
      staff_id: string; start_time: string; end_time: string; template_id: string | null; notes: string | null; work_date: Date | string;
    }>(
      `SELECT staff_id, start_time, end_time, template_id, notes, work_date FROM staff_shifts
       WHERE venue_id=$1 AND status='PUBLISHED' AND work_date >= $2::date AND work_date < ($2::date + 7)`,
      [input.venueId, input.fromWeekStart],
    );
    const created = [];
    for (const row of source.rows) {
      const offset = daysBetween(input.fromWeekStart, isoDate(row.work_date));
      const workDate = addDays(input.toWeekStart, offset);
      created.push(await saveShift(db, actor, {
        staffId: row.staff_id,
        venueId: input.venueId,
        workDate,
        startTime: clockTime(row.start_time),
        endTime: clockTime(row.end_time),
        templateId: row.template_id ?? undefined,
        notes: row.notes ?? undefined,
      }));
    }
    res.status(201).json({ success: true, data: created });
  });

  router.get('/leave', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const rows = await db.query(
      `SELECT l.*, p.display_name, p.employee_code FROM staff_leave_requests l
       JOIN staff_profiles p ON p.id=l.staff_id
       WHERE ($1::uuid IS NULL OR l.staff_id=$1)
         AND ($2::uuid[] IS NULL OR l.venue_id = ANY($2) OR l.staff_id=$3)
       ORDER BY l.created_at DESC`,
      [actor.admin || actor.manager ? null : actor.profile?.id ?? null, actor.admin ? null : actor.venueIds, actor.profile?.id ?? null],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.post('/leave', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const input = staffLeaveRequestSchema.parse(req.body);
    const staffId = input.staffId && (actor.admin || actor.manager) ? input.staffId : actor.profile?.id;
    if (!staffId) throw new StaffError(403, 'STAFF_PROFILE_REQUIRED', 'Staff profile required');
    const profile = await loadProfile(db, staffId);
    if (profile.status !== 'ACTIVE') throw new StaffError(403, 'STAFF_INACTIVE', 'Active staff profile required');
    if (profile.id !== actor.profile?.id) await assertCanManageProfile(db, actor, profile);
    if (input.endDate < input.startDate) throw new StaffError(400, 'LEAVE_RANGE_INVALID', 'Leave end date must be on or after the start date');
    await assertVenueAccess(actor, input.venueId, true);
    const created = await db.query(
      `INSERT INTO staff_leave_requests(staff_id, venue_id, kind, start_date, end_date, reason)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [profile.id, input.venueId, input.kind, input.startDate, input.endDate, input.reason],
    );
    res.status(201).json({ success: true, data: created.rows[0] });
  });

  router.post('/leave/:id/decide', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    const input = staffDecisionSchema.parse(req.body);
    const leave = (await db.query<{ id: string; staff_id: string; venue_id: string; start_date: Date | string; end_date: Date | string; status: string; kind: string }>(
      'SELECT * FROM staff_leave_requests WHERE id=$1',
      [req.params.id],
    )).rows[0];
    if (!leave) throw new StaffError(404, 'LEAVE_NOT_FOUND', 'Leave request was not found');
    await assertApprover(actor, leave.venue_id);
    const updated = await db.query(
      `UPDATE staff_leave_requests SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1 RETURNING *`,
      [leave.id, input.decision, actor.userId, input.note ?? null],
    );
    if (input.decision === 'APPROVED') {
      if (leave.kind === 'UNAVAILABLE') {
        await db.query(
          `INSERT INTO staff_unavailability(staff_id, venue_id, start_date, end_date, reason)
           SELECT staff_id, venue_id, start_date, end_date, reason FROM staff_leave_requests WHERE id=$1`,
          [leave.id],
        );
      }
      await db.query(
        `UPDATE staff_shifts SET status='CANCELLED', updated_at=now()
         WHERE staff_id=$1 AND status='PUBLISHED' AND work_date BETWEEN $2 AND $3`,
        [leave.staff_id, isoDate(leave.start_date), isoDate(leave.end_date)],
      );
    }
    await audit(db, actor.userId, 'LEAVE_DECIDE', 'leave', leave.id, leave.venue_id, input);
    res.json({ success: true, data: updated.rows[0] });
  });

  router.get('/swaps', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const rows = await db.query(
      `SELECT sw.*,
              requester.employee_code AS requester_code,
              requester.display_name AS requester_name,
              target.employee_code AS target_code,
              target.display_name AS target_name,
              s.work_date, s.start_time, s.end_time
       FROM staff_shift_swaps sw
       JOIN staff_profiles requester ON requester.id = sw.requester_staff_id
       JOIN staff_profiles target ON target.id = sw.target_staff_id
       JOIN staff_shifts s ON s.id = sw.shift_id
       WHERE $1::boolean
          OR ($2::boolean AND sw.venue_id = ANY($3))
          OR sw.requester_staff_id=$4
          OR sw.target_staff_id=$4
       ORDER BY sw.created_at DESC`,
      [actor.admin, actor.manager && !actor.admin, actor.venueIds, actor.profile?.id ?? null],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.post('/swaps', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    if (!actor.profile) throw new StaffError(403, 'STAFF_PROFILE_REQUIRED', 'Staff profile required');
    const input = staffSwapRequestSchema.parse(req.body);
    const shift = await loadShift(db, input.shiftId);
    if (shift.staff_id !== actor.profile.id && !actor.admin && !actor.manager) {
      throw new StaffError(403, 'SWAP_OWNER_REQUIRED', 'You can only request a swap for your own shift');
    }
    const created = await db.query(
      `INSERT INTO staff_shift_swaps(shift_id, requester_staff_id, target_staff_id, venue_id, reason)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [shift.id, shift.staff_id, input.targetStaffId, shift.venue_id, input.reason],
    );
    res.status(201).json({ success: true, data: created.rows[0] });
  });

  router.post('/swaps/:id/decide', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    const input = staffDecisionSchema.parse(req.body);
    const swap = (await db.query<{ id: string; shift_id: string; target_staff_id: string; venue_id: string; status: string }>(
      'SELECT * FROM staff_shift_swaps WHERE id=$1',
      [req.params.id],
    )).rows[0];
    if (!swap) throw new StaffError(404, 'SWAP_NOT_FOUND', 'Shift swap was not found');
    await assertApprover(actor, swap.venue_id);
    if (input.decision === 'APPROVED') {
      const shift = await loadShift(db, swap.shift_id);
      await saveShift(db, actor, {
        staffId: swap.target_staff_id,
        venueId: shift.venue_id,
        workDate: isoDate(shift.work_date),
        startTime: clockTime(shift.start_time),
        endTime: clockTime(shift.end_time),
      }, shift.id);
    }
    const updated = await db.query(
      `UPDATE staff_shift_swaps SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1 RETURNING *`,
      [swap.id, input.decision, actor.userId, input.note ?? null],
    );
    await audit(db, actor.userId, 'SWAP_DECIDE', 'swap', swap.id, swap.venue_id, input);
    res.json({ success: true, data: updated.rows[0] });
  });

  router.get('/attendance', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const rows = await db.query(
      `SELECT a.*, p.display_name, p.employee_code, s.work_date, s.start_time, s.end_time
       FROM staff_attendance a
       JOIN staff_profiles p ON p.id=a.staff_id
       JOIN staff_shifts s ON s.id=a.shift_id
       WHERE ($1::uuid IS NULL OR a.staff_id=$1)
         AND ($2::uuid[] IS NULL OR a.venue_id = ANY($2) OR a.staff_id=$3)
       ORDER BY s.work_date DESC, s.start_time`,
      [actor.admin || actor.manager ? null : actor.profile?.id ?? null, actor.admin ? null : actor.venueIds, actor.profile?.id ?? null],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.get('/attendance/summary', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    requireManager(actor);
    const month = typeof req.query.month === 'string' ? req.query.month : todayIso().slice(0, 7);
    const rows = await db.query(
      `SELECT p.employee_code, p.display_name,
              count(*) FILTER (WHERE a.check_in_at IS NOT NULL) present,
              count(*) FILTER (WHERE a.late) late,
              count(*) FILTER (WHERE a.status='MISSING_OUT') missing_out
       FROM staff_attendance a JOIN staff_profiles p ON p.id=a.staff_id
       JOIN staff_shifts s ON s.id=a.shift_id
       WHERE to_char(s.work_date, 'YYYY-MM')=$1 AND ($2::uuid[] IS NULL OR a.venue_id = ANY($2))
       GROUP BY p.employee_code, p.display_name
       ORDER BY p.employee_code`,
      [month, actor.admin ? null : actor.venueIds],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.post('/attendance/check-in', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    if (!actor.profile || actor.profile.status !== 'ACTIVE') throw new StaffError(403, 'STAFF_INACTIVE', 'Active staff profile required');
    const shift = await todaysShift(db, actor.profile.id, typeof req.body?.shiftId === 'string' ? req.body.shiftId : null);
    const venue = await getVenue(shift.venue_id);
    const start = combineDateTime(isoDate(shift.work_date), clockTime(shift.start_time), venue.timezone);
    const now = new Date();
    const allowed = canCheckIn(now, start);
    if (!allowed.ok) throw new StaffError(409, allowed.code ?? 'CHECK_IN_TOO_EARLY', allowed.message ?? 'Check-in is not open');
    try {
      const created = await db.query(
        `INSERT INTO staff_attendance(staff_id, shift_id, venue_id, check_in_at, late, status)
         VALUES ($1,$2,$3,$4,$5,'OPEN') RETURNING *`,
        [actor.profile.id, shift.id, shift.venue_id, now.toISOString(), isLate(now, start)],
      );
      res.status(201).json({ success: true, data: created.rows[0] });
    } catch (error) {
      if (isUnique(error)) throw new StaffError(409, 'ATTENDANCE_EXISTS', 'This shift already has an attendance record');
      throw error;
    }
  });

  router.post('/attendance/check-out', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    if (!actor.profile) throw new StaffError(403, 'STAFF_PROFILE_REQUIRED', 'Staff profile required');
    const open = (await db.query<{ id: string }>(
      `SELECT id FROM staff_attendance WHERE staff_id=$1 AND status='OPEN' ORDER BY check_in_at DESC LIMIT 1`,
      [actor.profile.id],
    )).rows[0];
    if (!open) throw new StaffError(409, 'NO_OPEN_ATTENDANCE', 'No open attendance record');
    const updated = await db.query(
      `UPDATE staff_attendance SET check_out_at=now(), status='CLOSED', updated_at=now() WHERE id=$1 RETURNING *`,
      [open.id],
    );
    res.json({ success: true, data: updated.rows[0] });
  });

  router.get('/attendance/corrections', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    requireManager(actor);
    const rows = await db.query(
      `SELECT c.*, p.employee_code, p.display_name, s.work_date
       FROM staff_attendance_corrections c
       JOIN staff_profiles p ON p.id = c.staff_id
       JOIN staff_shifts s ON s.id = c.shift_id
       WHERE ($1::uuid[] IS NULL OR c.venue_id = ANY($1))
       ORDER BY c.created_at DESC`,
      [actor.admin ? null : actor.venueIds],
    );
    res.json({ success: true, data: rows.rows });
  });

  router.post('/attendance/corrections', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const input = staffAttendanceCorrectionSchema.parse(req.body);
    const shift = await loadShift(db, input.shiftId);
    await assertVenueAccess(actor, shift.venue_id);
    const current = (await db.query('SELECT * FROM staff_attendance WHERE shift_id=$1', [shift.id])).rows[0] ?? null;
    const created = await db.query(
      `INSERT INTO staff_attendance_corrections(attendance_id, shift_id, staff_id, venue_id, requested_by, check_in_at, check_out_at, reason, before_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [current?.id ?? input.attendanceId ?? null, shift.id, shift.staff_id, shift.venue_id, actor.userId, input.checkInAt ?? null, input.checkOutAt ?? null, input.reason, current],
    );
    res.status(201).json({ success: true, data: created.rows[0] });
  });

  router.post('/attendance/corrections/:id/decide', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    const input = staffDecisionSchema.parse(req.body);
    const correction = (await db.query<{
      id: string; attendance_id: string | null; shift_id: string; staff_id: string; venue_id: string;
      check_in_at: Date | null; check_out_at: Date | null; status: string;
    }>('SELECT * FROM staff_attendance_corrections WHERE id=$1', [req.params.id])).rows[0];
    if (!correction) throw new StaffError(404, 'CORRECTION_NOT_FOUND', 'Correction was not found');
    await assertApprover(actor, correction.venue_id);
    if (input.decision === 'APPROVED') {
      const shift = await loadShift(db, correction.shift_id);
      const venue = await getVenue(shift.venue_id);
      const start = combineDateTime(isoDate(shift.work_date), clockTime(shift.start_time), venue.timezone);
      const checkIn = correction.check_in_at ? new Date(correction.check_in_at) : null;
      if (correction.attendance_id) {
        await db.query(
          `UPDATE staff_attendance SET check_in_at=COALESCE($2, check_in_at), check_out_at=COALESCE($3, check_out_at),
             late=$4, status=CASE WHEN COALESCE($3, check_out_at) IS NULL THEN 'OPEN' ELSE 'CLOSED' END, updated_at=now()
           WHERE id=$1`,
          [correction.attendance_id, correction.check_in_at, correction.check_out_at, checkIn ? isLate(checkIn, start) : false],
        );
      } else {
        await db.query(
          `INSERT INTO staff_attendance(staff_id, shift_id, venue_id, check_in_at, check_out_at, late, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (shift_id) DO UPDATE SET check_in_at=EXCLUDED.check_in_at, check_out_at=EXCLUDED.check_out_at, late=EXCLUDED.late, status=EXCLUDED.status, updated_at=now()`,
          [correction.staff_id, correction.shift_id, correction.venue_id, correction.check_in_at, correction.check_out_at, checkIn ? isLate(checkIn, start) : false, correction.check_out_at ? 'CLOSED' : 'OPEN'],
        );
      }
    }
    const updated = await db.query(
      `UPDATE staff_attendance_corrections SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1 RETURNING *`,
      [correction.id, input.decision, actor.userId, input.note ?? null],
    );
    await audit(db, actor.userId, 'ATTENDANCE_CORRECTION', 'attendance', correction.id, correction.venue_id, input);
    res.json({ success: true, data: updated.rows[0] });
  });

  router.get('/tasks', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const rows = await db.query(
      `SELECT t.*, COALESCE(array_agg(a.staff_id) FILTER (WHERE a.staff_id IS NOT NULL), ARRAY[]::uuid[]) assignee_ids
       FROM staff_tasks t
       LEFT JOIN staff_task_assignments a ON a.task_id=t.id
       WHERE ($1::uuid[] IS NULL OR t.venue_id = ANY($1) OR a.staff_id=$2)
         AND ($3::boolean OR a.staff_id=$2)
       GROUP BY t.id
       ORDER BY t.due_at`,
      [actor.admin ? null : actor.venueIds, actor.profile?.id ?? null, actor.admin || actor.manager],
    );
    const now = Date.now();
    res.json({
      success: true,
      data: rows.rows.map((row) => ({ ...row, overdue: row.status !== 'DONE' && row.status !== 'CANCELLED' && new Date(row.due_at).getTime() < now })),
    });
  });

  router.post('/tasks', ...staff, async (req, res) => {
    const actor = await requireActor(db, req, true);
    if (!actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const input = staffTaskSchema.parse(req.body);
    await assertVenueAccess(actor, input.venueId);
    const created = await db.transaction(async (client) => {
      const task = await client.query(
        `INSERT INTO staff_tasks(venue_id, title, description, category, priority, due_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [input.venueId, input.title, input.description ?? null, input.category, input.priority, input.dueAt, actor.userId],
      );
      for (const staffId of input.assigneeIds) {
        const profile = await loadProfile(db, staffId);
        if (profile.status !== 'ACTIVE') throw new StaffError(409, 'STAFF_INACTIVE', 'Cannot assign a task to inactive staff');
        await client.query('INSERT INTO staff_task_assignments(task_id, staff_id) VALUES ($1,$2)', [task.rows[0].id, staffId]);
      }
      await client.query(
        `INSERT INTO staff_task_history(task_id, actor_id, action, after_data) VALUES ($1,$2,'CREATE',$3)`,
        [task.rows[0].id, actor.userId, task.rows[0]],
      );
      return task.rows[0];
    });
    res.status(201).json({ success: true, data: created });
  });

  router.patch('/tasks/:id', ...staff, async (req, res) => {
    const actor = await requireActor(db, req);
    const input = staffTaskStatusSchema.parse(req.body);
    const task = (await db.query<{ id: string; venue_id: string; status: string; title: string; description: string | null; category: string; priority: string; due_at: Date | string }>('SELECT * FROM staff_tasks WHERE id=$1', [req.params.id])).rows[0];
    if (!task) throw new StaffError(404, 'TASK_NOT_FOUND', 'Task was not found');
    const assigned = actor.profile
      ? (await db.query('SELECT 1 FROM staff_task_assignments WHERE task_id=$1 AND staff_id=$2', [task.id, actor.profile.id])).rowCount
      : 0;
    if (!assigned && !actor.admin && !actor.manager) throw new StaffError(403, 'TASK_OWNER_REQUIRED', 'You can only update your own tasks');
    if ((actor.manager || actor.admin) && !assigned) await assertVenueAccess(actor, task.venue_id);
    const managerEdit = Boolean(input.title || input.description !== undefined || input.category || input.priority || input.dueAt || input.assigneeIds);
    if (managerEdit && !actor.admin && !actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
    const updated = await db.query(
      `UPDATE staff_tasks SET status=$2, title=$3, description=$4, category=$5, priority=$6, due_at=$7, updated_at=now() WHERE id=$1 RETURNING *`,
      [
        task.id,
        input.status ?? task.status,
        input.title ?? task.title,
        input.description === undefined ? task.description : input.description,
        input.category ?? task.category,
        input.priority ?? task.priority,
        input.dueAt ?? task.due_at,
      ],
    );
    if (input.assigneeIds) {
      await db.query('DELETE FROM staff_task_assignments WHERE task_id=$1', [task.id]);
      for (const staffId of input.assigneeIds) {
        await db.query('INSERT INTO staff_task_assignments(task_id, staff_id) VALUES ($1,$2)', [task.id, staffId]);
      }
    }
    await db.query(
      `INSERT INTO staff_task_history(task_id, actor_id, action, before_data, after_data) VALUES ($1,$2,'STATUS',$3,$4)`,
      [task.id, actor.userId, task, updated.rows[0]],
    );
    res.json({ success: true, data: updated.rows[0] });
  });

  return router;
}

type Actor = {
  userId: string;
  admin: boolean;
  manager: boolean;
  venueIds: string[];
  profile: ProfileRow | null;
};

async function requireActor(db: Postgres, req: Request, managerSurface = false): Promise<Actor> {
  const context = readAuthContext(req);
  if (!context) throw new StaffError(401, 'AUTH_CONTEXT_REQUIRED', 'Verified user context is required');
  const user = await getIdentityUser(context.subject).catch(() => null);
  if (user && !user.active) throw new StaffError(403, 'ACCOUNT_INACTIVE', 'Account is inactive');
  const profile = await profileByUser(db, context.subject);
  const admin = context.roles.has('ADMIN');
  if (!admin && (!profile || profile.status !== 'ACTIVE') && managerSurface) {
    throw new StaffError(403, 'STAFF_INACTIVE', 'Active staff profile required');
  }
  const access = await getStaffAccess(context.subject);
  if (!access.active) throw new StaffError(403, 'ACCOUNT_INACTIVE', 'Account is inactive');
  if (!admin && !access.modules.includes('staff')) {
    throw new StaffError(403, 'MODULE_DENIED', 'Staff module is not assigned to your user group');
  }
  assertStaffScreen(access, admin, req);
  const venueIds = profile ? await openVenueIds(db, profile.id) : [];
  return {
    userId: context.subject,
    admin,
    manager: admin || profile?.designation === 'Venue Manager' || profile?.designation === 'Admin',
    venueIds,
    profile,
  };
}

function assertStaffScreen(access: { menus: Array<{ url: string; canAll: boolean; canAdd: boolean; canEdit: boolean; canDetails: boolean }> }, admin: boolean, req: Request) {
  if (admin) return;
  const screen = staffScreenFor(req.path);
  const menu = access.menus.find((item) => item.url === screen) ?? access.menus.find((item) => item.url === '/admin/staff');
  const action = req.method === 'GET' ? 'details' : req.method === 'POST' ? 'add' : 'edit';
  const allowed = Boolean(menu && (menu.canAll || (action === 'details' ? menu.canDetails : action === 'add' ? menu.canAdd : menu.canEdit)));
  if (!allowed) throw new StaffError(403, 'SCREEN_DENIED', 'You do not have rights for this staff page');
}

function staffScreenFor(path: string): string {
  if (path.startsWith('/profiles')) return '/admin/staff/directory';
  if (path.startsWith('/assignments')) return '/admin/staff/assignments';
  if (path.startsWith('/default-shifts') || path.startsWith('/shift') || path.startsWith('/swaps') || path.startsWith('/colleagues')) return '/admin/staff/shifts';
  if (path.startsWith('/leave')) return '/admin/staff/leave';
  if (path.startsWith('/attendance')) return '/admin/staff/attendance';
  if (path.startsWith('/tasks')) return '/admin/staff/tasks';
  if (path === '/me') return '/admin/staff/me';
  return '/admin/staff';
}

async function profileByUser(db: Postgres, userId: string): Promise<ProfileRow | null> {
  return (await db.query<ProfileRow>('SELECT * FROM staff_profiles WHERE user_id=$1', [userId])).rows[0] ?? null;
}

async function loadProfile(db: Postgres, id: string): Promise<ProfileRow> {
  const row = (await db.query<ProfileRow>('SELECT * FROM staff_profiles WHERE id=$1', [id])).rows[0];
  if (!row) throw new StaffError(404, 'STAFF_NOT_FOUND', 'Staff profile was not found');
  return row;
}

async function openVenueIds(db: Postgres, staffId: string): Promise<string[]> {
  const rows = await db.query<{ venue_id: string }>(
    'SELECT venue_id FROM staff_venue_assignments WHERE staff_id=$1 AND ended_at IS NULL',
    [staffId],
  );
  return rows.rows.map((row) => row.venue_id);
}

async function publicProfile(db: Postgres, row: ProfileRow, includePhone: boolean) {
  const assignments = await db.query(
    `SELECT venue_id, is_primary, started_at, ended_at FROM staff_venue_assignments WHERE staff_id=$1 ORDER BY started_at DESC`,
    [row.id],
  );
  return {
    id: row.id,
    userId: row.user_id,
    employeeCode: row.employee_code,
    displayName: row.display_name,
    email: row.email,
    phone: includePhone ? row.phone : null,
    photoUrl: row.photo_url,
    designation: row.designation,
    department: row.department,
    joiningDate: isoDate(row.joining_date),
    status: row.status,
    venues: assignments.rows,
    createdAt: row.created_at.toISOString(),
  };
}

function requireManager(actor: Actor) {
  if (!actor.admin && !actor.manager) {
    throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
  }
}

async function assertCanSeeProfile(db: Postgres, actor: Actor, profile: ProfileRow) {
  if (actor.admin || profile.user_id === actor.userId) return;
  if (!actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
  const venues = await openVenueIds(db, profile.id);
  if (venues.some((id) => actor.venueIds.includes(id))) return;
  throw new StaffError(403, 'VENUE_SCOPE_DENIED', 'This staff member is outside your venues');
}

async function assertCanManageProfile(db: Postgres, actor: Actor, profile: ProfileRow) {
  if (actor.admin) return;
  if (!actor.manager) throw new StaffError(403, 'STAFF_MANAGER_REQUIRED', 'Manager access is required');
  const venues = await openVenueIds(db, profile.id);
  if (venues.length === 0 || venues.some((id) => actor.venueIds.includes(id))) return;
  throw new StaffError(403, 'VENUE_SCOPE_DENIED', 'Venue Managers can only manage staff in authorized venues');
}

async function assertVenueAccess(actor: Actor, venueId: string, allowSelf = false) {
  await getVenue(venueId);
  if (actor.admin) return;
  if (actor.venueIds.includes(venueId)) return;
  if (allowSelf && actor.profile) return;
  throw new StaffError(403, 'VENUE_SCOPE_DENIED', 'This venue is outside your assignment');
}

async function assertApprover(actor: Actor, venueId: string) {
  if (actor.admin) return;
  if (actor.manager && actor.venueIds.includes(venueId)) return;
  throw new StaffError(403, 'APPROVAL_DENIED', 'Venue Manager approval is required for this venue');
}

async function replaceAssignments(db: Postgres, staffId: string, primaryVenueId: string, secondaryVenueIds: string[], actorId: string) {
  const unique = [...new Set([primaryVenueId, ...secondaryVenueIds])];
  await db.transaction(async (client) => {
    await client.query(
      `UPDATE staff_venue_assignments SET ended_at=now() WHERE staff_id=$1 AND ended_at IS NULL`,
      [staffId],
    );
    for (const venueId of unique) {
      await client.query(
        `INSERT INTO staff_venue_assignments(staff_id, venue_id, is_primary) VALUES ($1,$2,$3)`,
        [staffId, venueId, venueId === primaryVenueId],
      );
    }
  });
  await audit(db, actorId, 'VENUE_ASSIGN', 'profile', staffId, primaryVenueId, { primaryVenueId, secondaryVenueIds });
}

async function saveShift(
  db: Postgres,
  actor: Actor,
  input: { staffId: string; venueId: string; workDate: string; startTime: string; endTime: string; templateId?: string; notes?: string },
  shiftId?: string,
) {
  await assertVenueAccess(actor, input.venueId);
  const profile = await loadProfile(db, input.staffId);
  if (profile.status !== 'ACTIVE') throw new StaffError(409, 'STAFF_INACTIVE', 'Inactive staff cannot be scheduled');
  if (hoursBetween(input.startTime, input.endTime) <= 0) throw new StaffError(400, 'SHIFT_TIME_INVALID', 'Shift end must be after start');
  const leave = await db.query(
    `SELECT 1 FROM staff_leave_requests
     WHERE staff_id=$1 AND status='APPROVED' AND start_date<=$2 AND end_date>=$2
     UNION ALL
     SELECT 1 FROM staff_unavailability WHERE staff_id=$1 AND start_date<=$2 AND end_date>=$2
     LIMIT 1`,
    [input.staffId, input.workDate],
  );
  if (leave.rowCount) throw new StaffError(409, 'STAFF_ON_LEAVE', 'Staff on approved leave or unavailability cannot be scheduled');
  return db.transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [input.staffId]);
    const existing = await client.query<{ id: string; start_time: string; end_time: string; work_date: Date | string }>(
      `SELECT id, start_time, end_time, work_date FROM staff_shifts
       WHERE staff_id=$1 AND status='PUBLISHED' AND ($2::uuid IS NULL OR id<>$2)`,
      [input.staffId, shiftId ?? null],
    );
    let dailyHours = 0;
    for (const row of existing.rows) {
      const date = isoDate(row.work_date);
      const start = clockTime(row.start_time);
      const end = clockTime(row.end_time);
      if (date === input.workDate) {
        dailyHours += hoursBetween(start, end);
        if (overlaps(start, end, input.startTime, input.endTime)) {
          throw new StaffError(409, 'SHIFT_OVERLAP', 'This employee already has an overlapping shift');
        }
      }
    }
    if (exceedsDailyHours(dailyHours, hoursBetween(input.startTime, input.endTime))) {
      throw new StaffError(409, 'SHIFT_DAILY_LIMIT', 'Maximum working time is 12 hours per employee per day');
    }
    if (shiftId) {
      const before = (await client.query('SELECT * FROM staff_shifts WHERE id=$1', [shiftId])).rows[0];
      const updated = await client.query(
        `UPDATE staff_shifts SET staff_id=$2, venue_id=$3, work_date=$4, start_time=$5, end_time=$6, template_id=$7, notes=$8, updated_at=now()
         WHERE id=$1 RETURNING *`,
        [shiftId, input.staffId, input.venueId, input.workDate, input.startTime, input.endTime, input.templateId ?? null, input.notes ?? null],
      );
      await client.query(
        `INSERT INTO staff_shift_history(shift_id, actor_id, action, before_data, after_data) VALUES ($1,$2,'UPDATE',$3,$4)`,
        [shiftId, actor.userId, before, updated.rows[0]],
      );
      return updated.rows[0];
    }
    const created = await client.query(
      `INSERT INTO staff_shifts(staff_id, venue_id, template_id, work_date, start_time, end_time, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [input.staffId, input.venueId, input.templateId ?? null, input.workDate, input.startTime, input.endTime, input.notes ?? null],
    );
    await client.query(
      `INSERT INTO staff_shift_history(shift_id, actor_id, action, after_data) VALUES ($1,$2,'CREATE',$3)`,
      [created.rows[0].id, actor.userId, created.rows[0]],
    );
    return created.rows[0];
  });
}

async function ensureDefaultTemplates(db: Postgres, venueId: string) {
  const existing = await db.query('SELECT 1 FROM staff_shift_templates WHERE venue_id=$1 AND active LIMIT 1', [venueId]);
  if (existing.rowCount) return;
  const hours = await getVenueHours(venueId);
  const today = hours.find((row) => row.active);
  const opens = today?.opensAt?.slice(0, 5) ?? '11:00';
  const closes = today?.closesAt?.slice(0, 5) ?? '21:00';
  const mid = midpoint(opens, closes);
  await db.query(
    `INSERT INTO staff_shift_templates(venue_id, name, start_time, end_time)
     VALUES ($1,'Morning',$2,$3), ($1,'Evening',$3,$4), ($1,'Full day',$2,$4)`,
    [venueId, opens, mid, closes],
  );
}

function midpoint(startTime: string, endTime: string): string {
  const start = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5));
  const end = Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3, 5));
  const mid = Math.round((start + end) / 2);
  return `${String(Math.floor(mid / 60)).padStart(2, '0')}:${String(mid % 60).padStart(2, '0')}`;
}

async function loadShift(db: Postgres, id: string) {
  const row = (await db.query<{
    id: string; staff_id: string; venue_id: string; work_date: Date | string; start_time: string; end_time: string;
    template_id: string | null; notes: string | null; status: string;
  }>('SELECT * FROM staff_shifts WHERE id=$1', [id])).rows[0];
  if (!row) throw new StaffError(404, 'SHIFT_NOT_FOUND', 'Shift was not found');
  return row;
}

async function todaysShift(db: Postgres, staffId: string, shiftId: string | null) {
  const row = (await db.query<{ id: string; venue_id: string; work_date: Date | string; start_time: string }>(
    `SELECT id, venue_id, work_date, start_time FROM staff_shifts
     WHERE staff_id=$1 AND status='PUBLISHED' AND work_date=$2 AND ($3::uuid IS NULL OR id=$3)
     ORDER BY start_time LIMIT 1`,
    [staffId, todayIso(), shiftId],
  )).rows[0];
  if (!row) throw new StaffError(404, 'SHIFT_NOT_FOUND', 'No published shift found for today');
  return row;
}

async function audit(db: Postgres, actorId: string, action: string, entityType: string, entityId: string, venueId: string | null, details: unknown) {
  await db.query(
    `INSERT INTO staff_audit_events(actor_id, action, entity_type, entity_id, venue_id, details) VALUES ($1,$2,$3,$4,$5,$6)`,
    [actorId, action, entityType, entityId, venueId, details],
  );
}

export async function backfillStaffProfiles(db: Postgres): Promise<number> {
  const users = await listStaffUsers();
  let created = 0;
  for (const user of users) {
    const existing = await profileByUser(db, user.id);
    if (existing) {
      await setStaffCode(user.id, existing.employee_code);
      continue;
    }
    const code = await db.transaction(async (client) => {
      const seq = await client.query<{ n: string }>("SELECT nextval('staff_employee_id_seq')::text n");
      const nextCode = employeeCode(Number(seq.rows[0]?.n ?? 1));
      await client.query(
        `INSERT INTO staff_profiles(user_id, employee_code, display_name, email, photo_url, designation, department, joining_date, status)
         VALUES ($1,$2,$3,$4,$5,'Front Desk','Operations', CURRENT_DATE, $6)
         ON CONFLICT (user_id) DO NOTHING`,
        [user.id, nextCode, user.displayName, user.email ?? '', null, user.active ? 'ACTIVE' : 'INACTIVE'],
      );
      return nextCode;
    });
    await setStaffCode(user.id, code);
    created += 1;
  }
  const admins = await listAdminUsers();
  for (const user of admins) {
    const existing = await profileByUser(db, user.id);
    if (existing) {
      await setStaffCode(user.id, existing.employee_code);
      continue;
    }
    const taken = await db.query<{ found: boolean }>(
      "SELECT true found FROM staff_profiles WHERE upper(employee_code)='ADMIN' LIMIT 1",
    );
    if (taken.rows[0]) continue;
    await db.query(
      `INSERT INTO staff_profiles(user_id, employee_code, display_name, email, photo_url, designation, department, joining_date, status)
       VALUES ($1,'ADMIN',$2,$3,NULL,'Admin','Operations', CURRENT_DATE, $4)
       ON CONFLICT (user_id) DO NOTHING`,
      [user.id, user.displayName, user.email ?? '', user.active ? 'ACTIVE' : 'INACTIVE'],
    );
    await setStaffCode(user.id, 'ADMIN');
    created += 1;
  }
  return created;
}

export async function markMissingCheckouts(db: Postgres): Promise<void> {
  await db.query(
    `UPDATE staff_attendance a SET status='MISSING_OUT', updated_at=now()
     FROM staff_shifts s
     WHERE a.shift_id=s.id AND a.status='OPEN' AND a.check_out_at IS NULL
       AND (s.work_date < CURRENT_DATE OR (s.work_date = CURRENT_DATE AND s.end_time < LOCALTIME))`,
  );
}

function todayIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00+05:30`);
  date.setDate(date.getDate() + days);
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function daysBetween(from: string, to: string): number {
  const start = new Date(`${from}T12:00:00+05:30`).getTime();
  const end = new Date(`${to}T12:00:00+05:30`).getTime();
  return Math.round((end - start) / 86_400_000);
}

function isUnique(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505');
}

export function sendStaffError(res: Response, error: unknown): boolean {
  if (error instanceof StaffError) {
    res.status(error.status).json({ success: false, message: error.message, code: error.code });
    return true;
  }
  return false;
}
