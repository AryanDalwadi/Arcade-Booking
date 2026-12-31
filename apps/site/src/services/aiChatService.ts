import type { AiBookingDraft, AiChatResponse, AiConversation, AiFeedback, AiFeedbackRating, AiMessage } from '@arcade/contracts';
import { api } from '../api';

const SESSION_KEY = 'arcade.site.ai.session';

export function readGuestSession(): string | null {
  return localStorage.getItem(SESSION_KEY);
}

export function saveGuestSession(token: string) {
  localStorage.setItem(SESSION_KEY, token);
}

function headers(sessionToken: string | null): HeadersInit {
  return sessionToken ? { 'x-ai-session': sessionToken } : {};
}

export async function ensureGuestSession(): Promise<string> {
  const existing = readGuestSession();
  if (existing) return existing;
  const created = await api<{ sessionToken: string }>('/api/ai/session', { method: 'POST' });
  saveGuestSession(created.sessionToken);
  return created.sessionToken;
}

export async function listConversations(token: string | null, sessionToken: string | null) {
  return api<AiConversation[]>('/api/ai/conversations', { headers: headers(sessionToken) }, token);
}

export async function createConversation(token: string | null, sessionToken: string | null) {
  return api<AiConversation>('/api/ai/conversations', {
    method: 'POST',
    headers: headers(sessionToken),
    body: JSON.stringify({}),
  }, token);
}

export async function listMessages(conversationId: string, token: string | null, sessionToken: string | null) {
  return api<AiMessage[]>(`/api/ai/conversations/${conversationId}/messages`, { headers: headers(sessionToken) }, token);
}

export async function saveConversationDraft(conversationId: string, draft: AiBookingDraft, token: string | null, sessionToken: string | null) {
  return api<{ draft: AiBookingDraft }>(`/api/ai/conversations/${conversationId}/draft`, {
    method: 'PUT',
    headers: headers(sessionToken),
    body: JSON.stringify({ draft }),
  }, token);
}

export async function archiveConversation(conversationId: string, token: string | null, sessionToken: string | null) {
  return api<void>(`/api/ai/conversations/${conversationId}`, {
    method: 'DELETE',
    headers: headers(sessionToken),
  }, token);
}

export async function sendChat(input: { conversationId?: string; message: string; draft?: AiChatResponse['draft'] }, token: string | null, sessionToken: string | null) {
  return api<AiChatResponse>('/api/ai/chat', {
    method: 'POST',
    headers: headers(sessionToken),
    body: JSON.stringify(input),
  }, token);
}

export async function sendFeedback(input: { conversationId: string; messageId?: string; rating: AiFeedbackRating }, token: string | null, sessionToken: string | null) {
  return api<AiFeedback>('/api/ai/feedback', {
    method: 'POST',
    headers: headers(sessionToken),
    body: JSON.stringify(input),
  }, token);
}

export async function listSuggestions() {
  return api<string[]>('/api/ai/suggestions');
}
