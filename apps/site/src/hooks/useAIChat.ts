import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AiBookingDraft, AiChatCard, AiConversation, AiMessage } from '@arcade/contracts';
import { ApiError } from '../api';
import { useAuth } from '../auth';
import { isEmptyPartyDraft, mergePartyDraft, readPartyDraft, revalidatePartyDraft, saveActiveConversationId } from '../partyDraft';
import { usePartyDraft } from '../partyDraftContext';
import {
  archiveConversation,
  createConversation,
  ensureGuestSession,
  listConversations,
  listMessages,
  listSuggestions,
  saveConversationDraft,
  sendChat,
  sendFeedback,
} from '../services/aiChatService';

const aiSuggestedQuestions = [
  'How does arcade booking work?',
  'What party packages are available?',
  'What is included in the Premium package?',
  'How can I book a birthday party?',
  'Which venues can host a party this weekend?',
  'What payment methods do you accept?',
  'What is your cancellation policy?',
  'How can I contact customer support?',
] as const;

const WELCOME: AiMessage = {
  id: 'welcome',
  conversationId: 'welcome',
  role: 'ASSISTANT',
  message: 'Hi, I am the Neon Arcade assistant. I can help you explore venues, party packages, games, and live availability. I cannot create a hold or take payment; the party booking page does that.',
  createdAt: new Date().toISOString(),
};

export function useAIChat() {
  const { token } = useAuth();
  const partyDraft = usePartyDraft();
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
  const [cards, setCards] = useState<AiChatCard[]>([]);
  const [continueBlocked, setContinueBlocked] = useState(false);
  const hadBooking = useRef(false);

  const showSuggestions = useMemo(
    () => messages.filter((item) => item.id !== 'welcome').length === 0,
    [messages],
  );

  const persistDraft = useCallback(async (next: AiBookingDraft, conversationId?: string | null) => {
    const id = conversationId ?? conversation?.id;
    if (!id) return;
    try {
      const session = sessionToken ?? await ensureGuestSession();
      await saveConversationDraft(id, next, token, session);
    } catch {
      // Local draft still updates even if the conversation copy cannot be saved.
    }
  }, [conversation?.id, sessionToken, token]);

  const applyServerDraft = useCallback((next?: AiBookingDraft) => {
    if (!next || isEmptyPartyDraft(next)) return;
    const local = readPartyDraft();
    if (isEmptyPartyDraft(local)) {
      partyDraft.setDraft(next);
      return;
    }
    partyDraft.setDraft(mergePartyDraft(local, next));
  }, [partyDraft]);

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
      saveActiveConversationId(current?.id ?? null);
      if (current?.draft) applyServerDraft(current.draft);
      else if (isEmptyPartyDraft(readPartyDraft())) partyDraft.clearDraft();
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
  }, [applyServerDraft, token]);

  useEffect(() => {
    if (open && !ready) void bootstrap();
  }, [bootstrap, open, ready]);

  useEffect(() => {
    setReady(false);
    setConversation(null);
    setMessages([WELCOME]);
    setCards([]);
  }, [token]);

  useEffect(() => {
    if (partyDraft.draft.venueId || partyDraft.draft.packageCode) {
      hadBooking.current = true;
      return;
    }
    if (hadBooking.current && isEmptyPartyDraft(partyDraft.draft)) {
      hadBooking.current = false;
      setCards([]);
    }
  }, [partyDraft.draft]);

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
      const result = await sendChat({
        conversationId: conversation?.id,
        message,
        draft: partyDraft.draft,
      }, token, session);
      setConversation(result.conversation);
      saveActiveConversationId(result.conversation.id);
      applyServerDraft(result.draft);
      setCards(result.cards ?? []);
      setContinueBlocked(false);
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
  }, [applyServerDraft, conversation?.id, partyDraft.draft, pending, sessionToken, token]);

  const startNew = useCallback(async () => {
    setError('');
    setPending(true);
    try {
      const session = sessionToken ?? await ensureGuestSession();
      if (conversation) await archiveConversation(conversation.id, token, session);
      const created = await createConversation(token, session);
      setConversation(created);
      saveActiveConversationId(created.id);
      setMessages([{ ...WELCOME, createdAt: new Date().toISOString() }]);
      setCards([]);
      setContinueBlocked(false);
      partyDraft.clearDraft();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not start a new conversation.');
    } finally {
      setPending(false);
    }
  }, [conversation, partyDraft, sessionToken, token]);

  const clearConversation = useCallback(async () => {
    if (!conversation) {
      setMessages([{ ...WELCOME, createdAt: new Date().toISOString() }]);
      setCards([]);
      partyDraft.clearDraft();
      return;
    }
    setPending(true);
    setError('');
    try {
      await archiveConversation(conversation.id, token, sessionToken);
      const created = await createConversation(token, sessionToken);
      setConversation(created);
      saveActiveConversationId(created.id);
      setMessages([{ ...WELCOME, createdAt: new Date().toISOString() }]);
      setCards([]);
      setContinueBlocked(false);
      partyDraft.clearDraft();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not clear the conversation.');
    } finally {
      setPending(false);
    }
  }, [conversation, partyDraft, sessionToken, token]);

  const retry = useCallback(() => {
    if (failedDraft) void send(failedDraft);
    else if (continueBlocked) setError('');
    else void bootstrap();
  }, [bootstrap, continueBlocked, failedDraft, send]);

  const rate = useCallback(async (messageId: string, rating: 'HELPFUL' | 'NOT_HELPFUL') => {
    if (!conversation) return;
    try {
      await sendFeedback({ conversationId: conversation.id, messageId, rating }, token, sessionToken);
    } catch {
      setError('Could not save feedback.');
    }
  }, [conversation, sessionToken, token]);

  const chooseVenue = useCallback((venueId: string, name: string) => {
    partyDraft.patchDraft({ venueId, venueName: name });
    void send(`I'd like to book at ${name}.`);
  }, [partyDraft, send]);

  const choosePackage = useCallback((packageCode: string, name: string) => {
    partyDraft.patchDraft({ packageCode, packageName: name });
    void send(`I'd like the ${name} package.`);
  }, [partyDraft, send]);

  const chooseSlot = useCallback((clock: string) => {
    partyDraft.patchDraft({ clock, quote: null });
    void send(`Please use the ${clock} start time.`);
  }, [partyDraft, send]);

  const continueToBooking = useCallback(async () => {
    setPending(true);
    setError('');
    setContinueBlocked(false);
    try {
      const checked = await revalidatePartyDraft(partyDraft.draft, token);
      partyDraft.setDraft(checked.draft);
      await persistDraft(checked.draft);
      if (checked.error) {
        setContinueBlocked(true);
        setError(checked.error);
        if (checked.slots && checked.draft.date) {
          setCards([{
            type: 'slots',
            date: checked.draft.date,
            timezone: checked.timezone ?? checked.draft.timezone ?? 'Asia/Kolkata',
            slots: checked.slots,
          }]);
        }
        return false;
      }
      return true;
    } catch (reason) {
      setContinueBlocked(true);
      setError(reason instanceof Error ? reason.message : 'Availability could not be confirmed. Please try again.');
      return false;
    } finally {
      setPending(false);
    }
  }, [partyDraft, persistDraft, token]);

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
    cards,
    bookingDraft: partyDraft.draft,
    chooseVenue,
    choosePackage,
    chooseSlot,
    continueToBooking,
    clearCompletedBooking: async () => {
      partyDraft.clearDraft();
      setCards([]);
      setContinueBlocked(false);
      setError('');
      await persistDraft({});
    },
  };
}
