import { z } from 'zod';

export const packageCodeSchema = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/);
export const partyTypeCodeSchema = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/);

const slugSchema = z.string().trim().toLowerCase().min(2).max(80).regex(
  /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  'Use lowercase letters, numbers, and hyphens',
);
const clockSchema = z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM');
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const optionalEmailSchema = z.string().trim().max(200).refine(
  (value) => value === '' || z.email().safeParse(value).success,
  'Enter a valid email',
);

export const inclusionSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  sortOrder: z.number().int(),
  active: z.boolean(),
});
export const createInclusionSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});
export const updateInclusionSchema = createInclusionSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: 'At least one field is required' },
);

export const partyTypeSchema = z.object({
  id: z.uuid(),
  code: partyTypeCodeSchema,
  title: z.string(),
  description: z.string(),
  sortOrder: z.number().int(),
  active: z.boolean(),
});
export const createPartyTypeSchema = z.object({
  title: z.string().trim().min(2).max(80),
  description: z.string().trim().max(2000).optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});
export const updatePartyTypeSchema = z.object({
  title: z.string().trim().min(2).max(80),
  description: z.string().trim().max(2000),
  active: z.boolean(),
});

const packageFieldsSchema = z.object({
  description: z.string().trim().max(2000),
  pricePerPersonCents: z.number().int().nonnegative(),
  currency: z.string().trim().length(3).toUpperCase(),
  minGuests: z.number().int().min(1).max(500),
  maxGuests: z.number().int().min(1).max(500),
  durationMinutes: z.number().int().min(15).max(480),
  active: z.boolean(),
  inclusionIds: z.array(z.uuid()),
}).refine((value) => value.maxGuests >= value.minGuests, {
  message: 'Maximum guests must be at least the minimum',
});

export const packageTemplateSchema = packageFieldsSchema.extend({
  code: packageCodeSchema,
  name: z.string(),
  sortOrder: z.number().int(),
});
export const createPackageTemplateSchema = packageFieldsSchema.extend({
  name: z.string().trim().min(2).max(80),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});
export const updatePackageTemplateSchema = packageFieldsSchema.extend({
  name: z.string().trim().min(2).max(80),
});

export const venuePackageSchema = packageTemplateSchema.extend({
  id: z.uuid(),
  venueId: z.uuid(),
});
export const updateVenuePackageSchema = packageFieldsSchema;

export const venueSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  city: z.string(),
  mall: z.string(),
  address: z.string(),
  phone: z.string(),
  email: z.string(),
  description: z.string(),
  timezone: z.string(),
  active: z.boolean(),
  partyTypeIds: z.array(z.uuid()),
  packageCodes: z.array(packageCodeSchema),
  createdAt: z.iso.datetime(),
});
export const createVenueSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: slugSchema,
  city: z.string().trim().max(80).optional(),
  mall: z.string().trim().max(120).optional(),
  address: z.string().trim().max(300).optional(),
  phone: z.string().trim().max(30).optional(),
  email: optionalEmailSchema.optional(),
  description: z.string().trim().max(2000).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  active: z.boolean().optional(),
  partyTypeIds: z.array(z.uuid()).min(1, 'Choose at least one party type'),
  packageCodes: z.array(packageCodeSchema).min(1, 'Choose at least one package'),
});
export const updateVenueSchema = createVenueSchema;

export const partyRoomSchema = z.object({
  id: z.uuid(),
  venueId: z.uuid(),
  name: z.string(),
  capacity: z.number().int().positive(),
  active: z.boolean(),
});
export const createPartyRoomSchema = z.object({
  name: z.string().trim().min(1).max(80),
  capacity: z.number().int().min(1).max(500),
  active: z.boolean().optional(),
});
export const updatePartyRoomSchema = createPartyRoomSchema;

export const venueHourSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  opensAt: clockSchema,
  closesAt: clockSchema,
  slotMinutes: z.number().int().min(15).max(240),
  active: z.boolean(),
}).refine((value) => !value.active || value.closesAt > value.opensAt, {
  message: 'Closing time must be after opening time',
});
export const replaceVenueHoursSchema = z.array(venueHourSchema).length(7).refine(
  (days) => new Set(days.map((day) => day.dayOfWeek)).size === 7,
  { message: 'Include each day of the week once' },
);

export const venueBlackoutSchema = z.object({
  id: z.uuid(),
  venueId: z.uuid(),
  blackoutDate: daySchema,
  reason: z.string(),
});
export const createVenueBlackoutSchema = z.object({
  blackoutDate: daySchema,
  reason: z.string().trim().max(200).optional(),
});

export const addonPricingModelSchema = z.enum(['FIXED', 'PER_GUEST', 'PER_UNIT']);

export const partyAddonToppingSelectionSchema = z.object({
  toppingId: z.uuid(),
  quantity: z.number().int().min(1).max(20),
});
export const partyAddonSelectionSchema = z.object({
  addonId: z.uuid(),
  quantity: z.number().int().min(1).max(500),
  sizeId: z.uuid().optional(),
  toppings: z.array(partyAddonToppingSelectionSchema).max(20).optional(),
}).superRefine((value, context) => {
  const toppingIds = value.toppings?.map((item) => item.toppingId) ?? [];
  if (new Set(toppingIds).size !== toppingIds.length) {
    context.addIssue({ code: 'custom', message: 'Each topping can be chosen once', path: ['toppings'] });
  }
});

export const createPartyBookingSchema = z.object({
  venueId: z.uuid(),
  packageCode: packageCodeSchema,
  guestCount: z.number().int().min(1).max(500),
  startAt: z.iso.datetime(),
  partyRoomId: z.uuid().optional(),
  customerEmail: z.email().optional(),
  addons: z.array(partyAddonSelectionSchema).max(30).optional(),
  redeemPoints: z.number().int().nonnegative().max(1_000_000).optional(),
  couponCode: z.string().trim().min(1).max(40).optional(),
  replaceHoldId: z.uuid().optional(),
  replaceHoldToken: z.string().min(16).max(200).optional(),
  userId: z.uuid().optional(),
}).superRefine((value, context) => {
  const keys = value.addons?.map((item) => `${item.addonId}:${item.sizeId ?? ''}`) ?? [];
  if (new Set(keys).size !== keys.length) {
    context.addIssue({ code: 'custom', message: 'Each size can be chosen once', path: ['addons'] });
  }
});

export const staffClaimPartyHoldSchema = z.object({
  token: z.string().min(16).max(200),
  userId: z.uuid(),
  couponCode: z.string().trim().min(1).max(40).optional(),
  redeemPoints: z.number().int().nonnegative().max(1_000_000).optional(),
});

export const addonCategorySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  sortOrder: z.number().int(),
  active: z.boolean(),
});
export const createAddonCategorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});
export const updateAddonCategorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  sortOrder: z.number().int().min(0).max(9999),
  active: z.boolean(),
});

export const addonSizeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  priceCents: z.number().int().nonnegative(),
  sortOrder: z.number().int(),
  active: z.boolean(),
});
export const addonToppingSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  priceCents: z.number().int().nonnegative(),
  maxQty: z.number().int(),
  sortOrder: z.number().int(),
  active: z.boolean(),
});
export const addonSizeInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  priceCents: z.number().int().nonnegative(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});
export const addonToppingInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  priceCents: z.number().int().nonnegative(),
  maxQty: z.number().int().min(1).max(20).optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});
const addonChoices = {
  sizes: z.array(addonSizeInputSchema).max(12).optional(),
  toppings: z.array(addonToppingInputSchema).max(20).optional(),
};

export const partyAddonSchema = z.object({
  id: z.uuid(),
  categoryId: z.uuid(),
  code: z.string(),
  name: z.string(),
  description: z.string(),
  imageUrl: z.string(),
  pricingModel: addonPricingModelSchema,
  unitPriceCents: z.number().int().nonnegative(),
  currency: z.string(),
  unitLabel: z.string(),
  minQty: z.number().int(),
  maxQty: z.number().int(),
  cutoffHours: z.number().int(),
  active: z.boolean(),
  sizes: z.array(addonSizeSchema).default([]),
  toppings: z.array(addonToppingSchema).default([]),
});
export const createPartyAddonSchema = z.object({
  categoryId: z.uuid(),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(2000).optional(),
  imageUrl: z.string().trim().max(500).optional(),
  pricingModel: addonPricingModelSchema,
  unitPriceCents: z.number().int().nonnegative(),
  unitLabel: z.string().trim().max(40).optional(),
  minQty: z.number().int().min(1).max(500).optional(),
  maxQty: z.number().int().min(1).max(500).optional(),
  cutoffHours: z.number().int().min(0).max(720).optional(),
  active: z.boolean().optional(),
  ...addonChoices,
}).refine((value) => (value.maxQty ?? value.minQty ?? 1) >= (value.minQty ?? 1), {
  message: 'Maximum quantity must be at least the minimum',
}).refine((value) => uniqueChoiceNames(value.sizes ?? []), {
  message: 'Each size name can be used once',
}).refine((value) => uniqueChoiceNames(value.toppings ?? []), {
  message: 'Each topping name can be used once',
});
export const updatePartyAddonSchema = z.object({
  categoryId: z.uuid(),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(2000),
  imageUrl: z.string().trim().max(500),
  pricingModel: addonPricingModelSchema,
  unitPriceCents: z.number().int().nonnegative(),
  unitLabel: z.string().trim().max(40),
  minQty: z.number().int().min(1).max(500),
  maxQty: z.number().int().min(1).max(500),
  cutoffHours: z.number().int().min(0).max(720),
  active: z.boolean(),
  ...addonChoices,
}).refine((value) => value.maxQty >= value.minQty, {
  message: 'Maximum quantity must be at least the minimum',
}).refine((value) => value.sizes === undefined || uniqueChoiceNames(value.sizes), {
  message: 'Each size name can be used once',
}).refine((value) => value.toppings === undefined || uniqueChoiceNames(value.toppings), {
  message: 'Each topping name can be used once',
});

function uniqueChoiceNames(items: Array<{ name: string }>) {
  const names = items.map((item) => item.name.trim().toLowerCase());
  return new Set(names).size === names.length;
}

export const venueAddonSizeSchema = addonSizeSchema.extend({
  stockQty: z.number().int().nonnegative().nullable(),
});
export const venueAddonToppingSchema = addonToppingSchema.extend({
  stockQty: z.number().int().nonnegative().nullable(),
});

export const venueAddonOfferSchema = z.object({
  id: z.uuid(),
  categoryId: z.uuid(),
  categoryName: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string(),
  imageUrl: z.string(),
  pricingModel: addonPricingModelSchema,
  unitPriceCents: z.number().int().nonnegative(),
  unitLabel: z.string(),
  minQty: z.number().int(),
  maxQty: z.number().int(),
  cutoffHours: z.number().int(),
  currency: z.string(),
  stockQty: z.number().int().nonnegative().nullable(),
  active: z.boolean(),
  sizes: z.array(venueAddonSizeSchema).default([]),
  toppings: z.array(venueAddonToppingSchema).default([]),
});
export const replaceVenueAddonsSchema = z.object({
  addons: z.array(z.object({
    addonId: z.uuid(),
    priceCents: z.number().int().nonnegative().nullable().optional(),
    stockQty: z.number().int().nonnegative().nullable().optional(),
    active: z.boolean().optional(),
    sizes: z.array(z.object({
      sizeId: z.uuid(),
      stockQty: z.number().int().nonnegative().nullable(),
    })).max(12).optional(),
  })).max(100),
  toppings: z.array(z.object({
    name: z.string().trim().min(1).max(40),
    stockQty: z.number().int().nonnegative().nullable(),
  })).max(100).optional(),
});

export const partyAddonLineSchema = z.object({
  addonId: z.uuid(),
  name: z.string(),
  pricingModel: addonPricingModelSchema,
  unitPriceCents: z.number().int().nonnegative(),
  quantity: z.number().int().positive(),
  guestCount: z.number().int().positive(),
  lineTotalCents: z.number().int().nonnegative(),
  currency: z.string().length(3),
});
export const taxModeSchema = z.enum(['EXCLUSIVE', 'INCLUSIVE']);

const taxRateBpsSchema = z.number().int().min(0).max(10000);

export const taxSettingsSchema = z.object({
  enabled: z.boolean(),
  gstRateBps: taxRateBpsSchema,
  cgstRateBps: taxRateBpsSchema,
  sgstRateBps: taxRateBpsSchema,
  igstRateBps: taxRateBpsSchema,
  mode: taxModeSchema,
  supplierState: z.string().trim().min(1).max(80),
  placeOfSupplyState: z.string().trim().min(1).max(80),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gatewayFeeBps: taxRateBpsSchema,
  gatewayTaxBps: taxRateBpsSchema,
}).superRefine((value, ctx) => {
  if (value.cgstRateBps + value.sgstRateBps !== value.gstRateBps) {
    ctx.addIssue({ code: 'custom', message: 'CGST plus SGST must equal the GST rate', path: ['cgstRateBps'] });
  }
  if (value.igstRateBps !== value.gstRateBps) {
    ctx.addIssue({ code: 'custom', message: 'IGST must equal the GST rate', path: ['igstRateBps'] });
  }
});

export const taxSnapshotSchema = z.object({
  mode: taxModeSchema,
  gstRateBps: taxRateBpsSchema,
  cgstRateBps: taxRateBpsSchema,
  sgstRateBps: taxRateBpsSchema,
  igstRateBps: taxRateBpsSchema,
  supplierState: z.string(),
  placeOfSupplyState: z.string(),
  intraState: z.boolean(),
  taxablePaise: z.number().int().nonnegative(),
  cgstPaise: z.number().int(),
  sgstPaise: z.number().int(),
  igstPaise: z.number().int(),
  taxPaise: z.number().int(),
  payablePaise: z.number().int().nonnegative(),
  gatewayFeeBps: taxRateBpsSchema,
  gatewayTaxBps: taxRateBpsSchema,
});

export const partyQuoteSchema = z.object({
  packageCents: z.number().int().nonnegative(),
  lines: z.array(partyAddonLineSchema),
  amountCents: z.number().int().positive(),
  subtotalCents: z.number().int().nonnegative().optional(),
  promotionDiscountCents: z.number().int().nonnegative().optional(),
  couponDiscountCents: z.number().int().nonnegative().optional(),
  couponCode: z.string().nullable().optional(),
  promotionName: z.string().nullable().optional(),
  publicOffers: z.array(z.object({
    id: z.string(),
    name: z.string(),
    discountCents: z.number().int().nonnegative(),
  })).optional(),
  loyaltyDiscountCents: z.number().int().nonnegative().default(0),
  payableBeforeTaxCents: z.number().int().nonnegative().optional(),
  taxableCents: z.number().int().nonnegative().nullable().optional(),
  cgstCents: z.number().int().nullable().optional(),
  sgstCents: z.number().int().nullable().optional(),
  igstCents: z.number().int().nullable().optional(),
  taxSnapshot: taxSnapshotSchema.nullable().optional(),
  currency: z.string().length(3),
  offers: z.array(z.object({
    addonId: z.uuid(),
    remaining: z.number().int().nonnegative().nullable(),
    reason: z.string().nullable(),
    sizes: z.array(z.object({
      sizeId: z.uuid(),
      remaining: z.number().int().nonnegative().nullable(),
      reason: z.string().nullable(),
    })).default([]),
    toppings: z.array(z.object({
      toppingId: z.uuid(),
      remaining: z.number().int().nonnegative().nullable(),
      reason: z.string().nullable(),
    })).default([]),
  })),
});

export const partyStartClocks = ['11:00', '15:00', '19:00'] as const;

export const partySlotAvailabilityStateSchema = z.enum([
  'AVAILABLE',
  'TEMPORARILY_HELD',
  'BOOKED',
  'UNAVAILABLE',
]);
export const partyDayAvailabilityStateSchema = z.enum(['AVAILABLE', 'PARTIAL', 'UNAVAILABLE']);
export const partyAvailabilitySlotSchema = z.object({
  clock: z.enum(partyStartClocks),
  state: partySlotAvailabilityStateSchema,
});
export const partyAvailabilityDaySchema = z.object({
  date: daySchema,
  state: partyDayAvailabilityStateSchema,
  slots: z.array(partyAvailabilitySlotSchema).length(3),
});
export const partyAvailabilitySchema = z.object({
  timezone: z.string(),
  days: z.array(partyAvailabilityDaySchema),
});

export const bookingRulesSchema = z.object({
  holdMinutes: z.number().int().min(1).max(120),
  paymentGraceMinutes: z.number().int().min(1).max(120).default(10),
  minGuests: z.number().int().min(1).max(500),
  slotMinutes: z.number().int().min(15).max(240),
  refundPolicy: z.string().trim().max(4000),
  rescheduleCutoffHours: z.number().int().min(0).max(720).default(24),
  cancellationCutoffHours: z.number().int().min(0).max(720).default(24),
  cancellationMode: z.enum(['AUTO', 'APPROVAL']).default('AUTO'),
  cancellationFeePercent: z.number().int().min(0).max(100).default(0),
});

export type PackageCode = z.infer<typeof packageCodeSchema>;
export type PartyTypeCode = z.infer<typeof partyTypeCodeSchema>;
export type Inclusion = z.infer<typeof inclusionSchema>;
export type CreateInclusion = z.infer<typeof createInclusionSchema>;
export type UpdateInclusion = z.infer<typeof updateInclusionSchema>;
export type PartyType = z.infer<typeof partyTypeSchema>;
export type CreatePartyType = z.infer<typeof createPartyTypeSchema>;
export type UpdatePartyType = z.infer<typeof updatePartyTypeSchema>;
export type PackageTemplate = z.infer<typeof packageTemplateSchema>;
export type CreatePackageTemplate = z.infer<typeof createPackageTemplateSchema>;
export type UpdatePackageTemplate = z.infer<typeof updatePackageTemplateSchema>;
export type VenuePackage = z.infer<typeof venuePackageSchema>;
export type UpdateVenuePackage = z.infer<typeof updateVenuePackageSchema>;
export type Venue = z.infer<typeof venueSchema>;
export type CreateVenue = z.infer<typeof createVenueSchema>;
export type UpdateVenue = z.infer<typeof updateVenueSchema>;
export type PartyRoom = z.infer<typeof partyRoomSchema>;
export type CreatePartyRoom = z.infer<typeof createPartyRoomSchema>;
export type UpdatePartyRoom = z.infer<typeof updatePartyRoomSchema>;
export type VenueHour = z.infer<typeof venueHourSchema>;
export type VenueBlackout = z.infer<typeof venueBlackoutSchema>;
export type CreatePartyBooking = z.infer<typeof createPartyBookingSchema>;
export type StaffClaimPartyHold = z.infer<typeof staffClaimPartyHoldSchema>;
export type AddonPricingModel = z.infer<typeof addonPricingModelSchema>;
export type AddonCategory = z.infer<typeof addonCategorySchema>;
export type CreateAddonCategory = z.infer<typeof createAddonCategorySchema>;
export type UpdateAddonCategory = z.infer<typeof updateAddonCategorySchema>;
export type PartyAddon = z.infer<typeof partyAddonSchema>;
export type CreatePartyAddon = z.infer<typeof createPartyAddonSchema>;
export type UpdatePartyAddon = z.infer<typeof updatePartyAddonSchema>;
export type VenueAddonOffer = z.infer<typeof venueAddonOfferSchema>;
export type ReplaceVenueAddons = z.infer<typeof replaceVenueAddonsSchema>;
export type PartyAddonLine = z.infer<typeof partyAddonLineSchema>;
export type PartyQuote = z.infer<typeof partyQuoteSchema>;
export type CreateVenueBlackout = z.infer<typeof createVenueBlackoutSchema>;
export type BookingRules = z.infer<typeof bookingRulesSchema>;
export type TaxMode = z.infer<typeof taxModeSchema>;
export type TaxSettings = z.infer<typeof taxSettingsSchema>;
export type TaxSnapshot = z.infer<typeof taxSnapshotSchema>;
export type PartySlotAvailabilityState = z.infer<typeof partySlotAvailabilityStateSchema>;
export type PartyDayAvailabilityState = z.infer<typeof partyDayAvailabilityStateSchema>;
export type PartyAvailability = z.infer<typeof partyAvailabilitySchema>;
