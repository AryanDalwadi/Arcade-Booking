import { z } from 'zod';

export const aiConversationStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);
export const aiMessageRoleSchema = z.enum(['USER', 'ASSISTANT']);
export const aiFeedbackRatingSchema = z.enum(['HELPFUL', 'NOT_HELPFUL']);

export const aiSuggestedQuestions = [
  'How does arcade booking work?',
  'What party packages are available?',
  'What is included in the Premium package?',
  'How can I book a birthday party?',
  'What payment methods do you accept?',
  'What is your cancellation policy?',
  'How can I contact customer support?',
] as const;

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
});

export const aiChatResponseSchema = z.object({
  conversation: aiConversationSchema,
  userMessage: aiMessageSchema,
  assistantMessage: aiMessageSchema,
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
export type AiFeedbackRequest = z.infer<typeof aiFeedbackRequestSchema>;
export type AiFeedback = z.infer<typeof aiFeedbackSchema>;
