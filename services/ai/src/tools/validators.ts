import { packageCodeSchema } from '@arcade/contracts';
import { z } from 'zod';

const uuid = z.uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const clock = z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM');

export const toolNames = [
  'get_venues',
  'get_venue_details',
  'get_packages',
  'get_games',
  'check_booking_availability',
  'calculate_booking_price',
  'get_booking_requirements',
] as const;

export type ToolName = typeof toolNames[number];

export const toolArgSchemas = {
  get_venues: z.object({
    city: z.string().trim().min(1).max(80).optional(),
    location: z.string().trim().min(1).max(80).optional(),
    venueId: uuid.optional(),
    guestCount: z.number().int().min(1).max(500).optional(),
  }),
  get_venue_details: z.object({
    venueId: uuid,
  }),
  get_packages: z.object({
    venueId: uuid.optional(),
    packageCode: packageCodeSchema.optional(),
    guestCount: z.number().int().min(1).max(500).optional(),
  }),
  get_games: z.object({
    machineId: uuid.optional(),
    durationMinutes: z.number().int().min(15).max(480).optional(),
    query: z.string().trim().min(1).max(80).optional(),
  }),
  check_booking_availability: z.object({
    venueId: uuid,
    packageCode: packageCodeSchema,
    bookingDate: day,
  }),
  calculate_booking_price: z.object({
    venueId: uuid,
    packageCode: packageCodeSchema,
    guestCount: z.number().int().min(1).max(500),
    bookingDate: day,
    clock,
    couponCode: z.string().trim().min(1).max(40).optional(),
  }),
  get_booking_requirements: z.object({
    venueId: uuid.optional(),
    packageCode: packageCodeSchema.optional(),
  }),
} as const;

export type ToolArgs = {
  [K in ToolName]: z.infer<(typeof toolArgSchemas)[K]>;
};

export function isToolName(value: string): value is ToolName {
  return (toolNames as readonly string[]).includes(value);
}

export function parseToolArgs<K extends ToolName>(name: K, args: unknown): ToolArgs[K] {
  return toolArgSchemas[name].parse(args ?? {}) as ToolArgs[K];
}
