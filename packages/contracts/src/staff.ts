import { z } from 'zod';

const moduleUrlSchema = z.string().trim().min(1).max(255).regex(/^\//, 'URL must start with /');
const moduleCodeSchema = z.string().trim().min(2).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers, and hyphens');
export const appModuleSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  label: z.string(),
  description: z.string(),
  icon: z.string(),
  url: z.string(),
  priority: z.number().int(),
  active: z.boolean(),
  isDefault: z.boolean().optional(),
});
export const createModuleSchema = z.object({
  code: moduleCodeSchema.optional(),
  label: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  icon: z.string().trim().min(1).max(64),
  url: moduleUrlSchema,
  priority: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});
export const updateModuleSchema = z.object({
  code: moduleCodeSchema.optional(),
  label: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).optional(),
  icon: z.string().trim().min(1).max(64).optional(),
  url: moduleUrlSchema.optional(),
  priority: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });
export const moduleIdParamSchema = z.object({ id: z.uuid() });
export const replaceGroupModulesSchema = z.object({
  moduleIds: z.array(z.uuid()),
  defaultModuleId: z.uuid().nullable().optional(),
});
export const groupModulesSchema = z.object({
  groupId: z.uuid(),
  moduleIds: z.array(z.uuid()),
  defaultModuleId: z.uuid().nullable(),
});
export const groupMenuRightsQuerySchema = z.object({
  groupId: z.uuid(),
});
export const replaceGroupMenuRightsSchema = z.object({
  groupId: z.uuid(),
  rights: z.array(z.object({
    menuId: z.uuid(),
    canAll: z.boolean(),
    canAdd: z.boolean(),
    canDelete: z.boolean(),
    canEdit: z.boolean(),
    canDetails: z.boolean(),
  })),
});

export const staffDesignationSchema = z.enum([
  'Admin',
  'Venue Manager',
  'Front Desk',
  'Party Coordinator',
  'Game Floor',
  'Maintenance',
]);
export const staffStatusSchema = z.enum(['ACTIVE', 'INACTIVE']);
export const createStaffProfileSchema = z.object({
  userId: z.uuid().optional(),
  email: z.email().optional(),
  password: z.string().min(8).max(72).optional(),
  displayName: z.string().trim().min(1).max(100).optional(),
  groupId: z.uuid().optional(),
  phone: z.string().trim().max(30).optional(),
  photoUrl: z.string().trim().min(1).max(2_000_000).optional(),
  designation: staffDesignationSchema,
  department: z.string().trim().min(1).max(80),
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  primaryVenueId: z.uuid().optional(),
  secondaryVenueIds: z.array(z.uuid()).optional(),
});
export const updateStaffProfileSchema = z.object({
  phone: z.string().trim().max(30).nullable().optional(),
  photoUrl: z.string().trim().min(1).max(2_000_000).nullable().optional(),
  designation: staffDesignationSchema.optional(),
  department: z.string().trim().min(1).max(80).optional(),
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  displayName: z.string().trim().min(1).max(100).optional(),
  status: staffStatusSchema.optional(),
}).refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });
export const staffPhotoSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  dataBase64: z.string().min(1).max(2_000_000),
});
export const staffVenueAssignmentSchema = z.object({
  staffId: z.uuid(),
  primaryVenueId: z.uuid(),
  secondaryVenueIds: z.array(z.uuid()).default([]),
});
export const staffShiftTemplateSchema = z.object({
  venueId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
});
export const createStaffShiftSchema = z.object({
  staffId: z.uuid(),
  venueId: z.uuid(),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  templateId: z.uuid().optional(),
  notes: z.string().trim().max(500).optional(),
});
export const copyStaffWeekSchema = z.object({
  venueId: z.uuid(),
  fromWeekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toWeekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export const staffDefaultShiftSchema = z.object({
  staffId: z.uuid(),
  venueId: z.uuid(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
});
export const applyStaffWeekSchema = z.object({
  staffId: z.uuid(),
  venueId: z.uuid(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});
export const applyStaffRangeSchema = z.object({
  staffId: z.uuid(),
  venueId: z.uuid(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  templateId: z.uuid().optional(),
});
export const updateStaffRangeSchema = applyStaffRangeSchema.extend({
  shiftIds: z.array(z.uuid()).min(1),
});
export const staffLeaveRequestSchema = z.object({
  staffId: z.uuid().optional(),
  venueId: z.uuid(),
  kind: z.enum(['LEAVE', 'UNAVAILABLE']),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(1).max(500),
});
export const staffDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().trim().max(500).optional(),
});
export const staffSwapRequestSchema = z.object({
  shiftId: z.uuid(),
  targetStaffId: z.uuid(),
  reason: z.string().trim().min(1).max(500),
});
export const staffAttendanceCorrectionSchema = z.object({
  attendanceId: z.uuid().optional(),
  shiftId: z.uuid(),
  checkInAt: z.string().datetime().optional(),
  checkOutAt: z.string().datetime().optional(),
  reason: z.string().trim().min(1).max(500),
});
export const staffTaskSchema = z.object({
  venueId: z.uuid(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).optional(),
  category: z.string().trim().min(1).max(80),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  dueAt: z.string().datetime(),
  assigneeIds: z.array(z.uuid()).min(1),
});
export const staffTaskStatusSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED']).optional(),
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  category: z.string().trim().min(1).max(80).optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  dueAt: z.string().datetime().optional(),
  assigneeIds: z.array(z.uuid()).min(1).optional(),
}).refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

export type AppModule = z.infer<typeof appModuleSchema>;
export type CreateModule = z.infer<typeof createModuleSchema>;
export type UpdateModule = z.infer<typeof updateModuleSchema>;
export type GroupModules = z.infer<typeof groupModulesSchema>;
export type ReplaceGroupModules = z.infer<typeof replaceGroupModulesSchema>;
export type StaffDesignation = z.infer<typeof staffDesignationSchema>;
export type CreateStaffProfile = z.infer<typeof createStaffProfileSchema>;
export type UpdateStaffProfile = z.infer<typeof updateStaffProfileSchema>;
