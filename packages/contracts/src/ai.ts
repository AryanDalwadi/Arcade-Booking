import { z } from 'zod';

export const aiConversationStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);
export const aiMessageRoleSchema = z.enum(['USER', 'ASSISTANT']);
export const aiFeedbackRatingSchema = z.enum(['HELPFUL', 'NOT_HELPFUL']);

export const aiSuggestedQuestions = [
  'How does arcade booking work?',
  'What party packages are available?',
  'What is included in the Premium package?',
  'How can I book a birthday party?',
  'Which venues can host a party this weekend?',
  'What payment methods do you accept?',
  'What is your cancellation policy?',
  'How can I contact customer support?',
] as const;

export const aiBookingQuoteSnapshotSchema = z.object({
  amountCents: z.number().int().positive(),
  currency: z.string().length(3),
  packageCents: z.number().int().nonnegative().optional(),
  loyaltyDiscountCents: z.number().int().nonnegative().optional(),
});

export const aiBookingDraftSchema = z.object({
  venueId: z.uuid().optional(),
  venueName: z.string().max(120).optional(),
  timezone: z.string().max(80).optional(),
  packageCode: z.string().trim().min(1).max(80).optional(),
  packageName: z.string().max(120).optional(),
  guestCount: z.number().int().min(1).max(500).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  clock: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  addons: z.array(z.object({
    addonId: z.uuid(),
    quantity: z.number().int().min(1).max(500),
    sizeId: z.uuid().optional(),
    toppings: z.array(z.object({
      toppingId: z.uuid(),
      quantity: z.number().int().min(1).max(20),
    })).max(20).optional(),
  })).max(30).optional(),
  couponCode: z.string().trim().min(1).max(40).optional(),
  quote: aiBookingQuoteSnapshotSchema.nullable().optional(),
});

export const aiChatCardSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('venues'),
    venues: z.array(z.object({
      id: z.uuid(),
      name: z.string(),
      city: z.string(),
      mall: z.string(),
      address: z.string(),
      description: z.string().optional(),
    })),
  }),
  z.object({
    type: z.literal('packages'),
    venueId: z.uuid().optional(),
    packages: z.array(z.object({
      code: z.string(),
      name: z.string(),
      description: z.string(),
      pricePerPersonCents: z.number().int().nonnegative(),
      currency: z.string(),
      minGuests: z.number().int(),
      maxGuests: z.number().int(),
      durationMinutes: z.number().int(),
    })),
  }),
  z.object({
    type: z.literal('slots'),
    date: z.string(),
    timezone: z.string(),
    slots: z.array(z.object({
      clock: z.string(),
      state: z.string(),
    })),
  }),
  z.object({
    type: z.literal('price'),
    amountCents: z.number().int().positive(),
    currency: z.string(),
    packageCents: z.number().int().nonnegative().optional(),
    guestCount: z.number().int().optional(),
    date: z.string().optional(),
    clock: z.string().optional(),
    venueName: z.string().optional(),
    packageName: z.string().optional(),
  }),
  z.object({
    type: z.literal('games'),
    games: z.array(z.object({
      id: z.uuid(),
      name: z.string(),
      status: z.string(),
      pricePerHourCents: z.number().int().nonnegative().nullable(),
      currency: z.string().nullable(),
      quoteCents: z.number().int().positive().optional(),
      durationMinutes: z.number().int().optional(),
    })),
  }),
]);

export const aiGuestSessionSchema = z.object({
  sessionToken: z.string().min(32).max(128),
});

export const createAiConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});

export const aiConversationSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  status: aiConversationStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  draft: aiBookingDraftSchema.optional(),
});

export const aiMessageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  role: aiMessageRoleSchema,
  message: z.string(),
  createdAt: z.string(),
});

export const aiChatRequestSchema = z.object({
  conversationId: z.uuid().optional(),
  message: z.string().trim().min(1).max(2000),
  draft: aiBookingDraftSchema.optional(),
});

export const aiDraftUpdateSchema = z.object({
  draft: aiBookingDraftSchema,
});

export const aiChatResponseSchema = z.object({
  conversation: aiConversationSchema,
  userMessage: aiMessageSchema,
  assistantMessage: aiMessageSchema,
  draft: aiBookingDraftSchema,
  cards: z.array(aiChatCardSchema),
});

export const aiFeedbackRequestSchema = z.object({
  conversationId: z.uuid(),
  messageId: z.uuid().optional(),
  rating: aiFeedbackRatingSchema,
});

export const aiFeedbackSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  messageId: z.uuid().nullable(),
  rating: aiFeedbackRatingSchema,
  createdAt: z.string(),
});

export type AiConversationStatus = z.infer<typeof aiConversationStatusSchema>;
export type AiMessageRole = z.infer<typeof aiMessageRoleSchema>;
export type AiFeedbackRating = z.infer<typeof aiFeedbackRatingSchema>;
export type AiGuestSession = z.infer<typeof aiGuestSessionSchema>;
export type CreateAiConversation = z.infer<typeof createAiConversationSchema>;
export type AiConversation = z.infer<typeof aiConversationSchema>;
export type AiMessage = z.infer<typeof aiMessageSchema>;
export type AiChatRequest = z.infer<typeof aiChatRequestSchema>;
export type AiChatResponse = z.infer<typeof aiChatResponseSchema>;
export type AiDraftUpdate = z.infer<typeof aiDraftUpdateSchema>;
export type AiBookingDraft = z.infer<typeof aiBookingDraftSchema>;
export type AiChatCard = z.infer<typeof aiChatCardSchema>;
export type AiBookingQuoteSnapshot = z.infer<typeof aiBookingQuoteSnapshotSchema>;
export type AiFeedbackRequest = z.infer<typeof aiFeedbackRequestSchema>;
export type AiFeedback = z.infer<typeof aiFeedbackSchema>;
