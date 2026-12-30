import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AiConversation, AiMessage } from '@arcade/contracts';

const aiSuggestedQuestions = [
  'How does arcade booking work?',
  'What party packages are available?',
  'What is included in the Premium package?',
  'How can I book a birthday party?',
  'What payment methods do you accept?',
  'What is your cancellation policy?',
  'How can I contact customer support?',
] as const;
import { ApiError } from '../api';
import { useAuth } from '../auth';
import {
  archiveConversation,
  createConversation,
  ensureGuestSession,
  listConversations,
  listMessages,
  listSuggestions,
  sendChat,
  sendFeedback,
} from '../services/aiChatService';

const WELCOME: AiMessage = {
  id: 'welcome',
  conversationId: 'welcome',
  role: 'ASSISTANT',
  message: 'Hi, I am the Neon Arcade assistant. I can explain booking, packages, payments, and how to use the website. I cannot create or change a booking for you.',
  createdAt: new Date().toISOString(),
};

export function useAIChat() {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [conversation, setConversation] = useState<AiConversation | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([WELCOME]);
  const [suggestions, setSuggestions] = useState<string[]>([...aiSuggestedQuestions]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [failedDraft, setFailedDraft] = useState('');

  const showSuggestions = useMemo(
    () => messages.filter((item) => item.id !== 'welcome').length === 0,
    [messages],
  );

  const bootstrap = useCallback(async () => {
    setError('');
    try {
      const session = await ensureGuestSession();
      setSessionToken(session);
      const [existing, questions] = await Promise.all([
        listConversations(token, session).catch(() => [] as AiConversation[]),
        listSuggestions().catch(() => [...aiSuggestedQuestions]),
      ]);
      setSuggestions(questions);
      const current = existing[0] ?? null;
      setConversation(current);
      if (!current) {
        setMessages([WELCOME]);
        setReady(true);
        return;
      }
      const history = await listMessages(current.id, token, session);
      setMessages(history.length > 0 ? history : [WELCOME]);
      setReady(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chat is unavailable right now.');
      setReady(true);
    }
  }, [token]);

  useEffect(() => {
    if (open && !ready) void bootstrap();
  }, [bootstrap, open, ready]);

  useEffect(() => {
    setReady(false);
    setConversation(null);
    setMessages([WELCOME]);
  }, [token]);

  const send = useCallback(async (text: string) => {
    const message = text.trim();
    if (!message || pending) return;
    const pendingId = `pending-${Date.now()}`;
    const pendingMessage: AiMessage = {
      id: pendingId,
      conversationId: conversation?.id ?? 'pending',
      role: 'USER',
      message,
      createdAt: new Date().toISOString(),
    };
    setPending(true);
    setError('');
    setFailedDraft('');
    setDraft('');
    setMessages((current) => [
      ...current.filter((item) => item.id !== 'welcome'),
      pendingMessage,
    ]);
    try {
      const session = sessionToken ?? await ensureGuestSession();
      setSessionToken(session);
      const result = await sendChat({ conversationId: conversation?.id, message }, token, session);
      setConversation(result.conversation);
      setMessages((current) => [
        ...current.filter((item) => item.id !== 'welcome' && item.id !== pendingId),
        result.userMessage,
        result.assistantMessage,
      ]);
    } catch (reason) {
      setMessages((current) => {
        const remaining = current.filter((item) => item.id !== pendingId);
        return remaining.length > 0 ? remaining : [{ ...WELCOME, createdAt: new Date().toISOString() }];
      });
      setDraft(message);
      setFailedDraft(message);
      setError(reason instanceof ApiError ? reason.message : 'The assistant could not reply. Please try again.');
    } finally {
      setPending(false);
    }
  }, [conversation?.id, pending, sessionToken, token]);

  const startNew = useCallback(async () => {
    setError('');
    setPending(true);
    try {
      const session = sessionToken ?? await ensureGuestSession();
      if (conversation) await archiveConversation(conversation.id, token, session);
      const created = await createConversation(token, session);
      setConversation(created);
      setMessages([{ ...WELCOME, createdAt: new Date().toISOString() }]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not start a new conversation.');
    } finally {
      setPending(false);
    }
  }, [conversation, sessionToken, token]);

  const clearConversation = useCallback(async () => {
    if (!conversation) {
      setMessages([{ ...WELCOME, createdAt: new Date().toISOString() }]);
      return;
    }
    setPending(true);
    setError('');
    try {
      await archiveConversation(conversation.id, token, sessionToken);
      const created = await createConversation(token, sessionToken);
      setConversation(created);
      setMessages([{ ...WELCOME, createdAt: new Date().toISOString() }]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not clear the conversation.');
    } finally {
      setPending(false);
    }
  }, [conversation, sessionToken, token]);

  const retry = useCallback(() => {
    if (failedDraft) void send(failedDraft);
    else void bootstrap();
  }, [bootstrap, failedDraft, send]);

  const rate = useCallback(async (messageId: string, rating: 'HELPFUL' | 'NOT_HELPFUL') => {
    if (!conversation) return;
    try {
      await sendFeedback({ conversationId: conversation.id, messageId, rating }, token, sessionToken);
    } catch {
      setError('Could not save feedback.');
    }
  }, [conversation, sessionToken, token]);

  return {
    open,
    setOpen,
    messages,
    suggestions,
    showSuggestions,
    draft,
    setDraft,
    pending,
    error,
    send,
    startNew,
    clearConversation,
    retry,
    rate,
  };
}
