import { useEffect, useRef } from 'react';
import type { AiBookingDraft, AiChatCard, AiMessage } from '@arcade/contracts';
import { AIChatCards } from './AIChatCards';
import { AIMessageBubble } from './AIMessageBubble';
import { AISuggestions } from './AISuggestions';
import { AITypingIndicator } from './AITypingIndicator';

export function AIMessageList({
  messages,
  suggestions,
  showSuggestions,
  pending,
  cards,
  bookingDraft,
  onPick,
  onRate,
  onChooseVenue,
  onChoosePackage,
  onChooseSlot,
  onEdit,
  onContinue,
}: {
  messages: AiMessage[];
  suggestions: string[];
  showSuggestions: boolean;
  pending: boolean;
  cards: AiChatCard[];
  bookingDraft: AiBookingDraft;
  onPick: (question: string) => void;
  onRate: (messageId: string, rating: 'HELPFUL' | 'NOT_HELPFUL') => void;
  onChooseVenue: (venueId: string, name: string) => void;
  onChoosePackage: (packageCode: string, name: string) => void;
  onChooseSlot: (clock: string) => void;
  onEdit: () => void;
  onContinue: () => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const hasConversation = messages.some((item) => item.id !== 'welcome');
    if (hasConversation || pending) {
      endRef.current?.scrollIntoView?.({ behavior: 'smooth' });
      return;
    }
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [messages, pending]);

  return (
    <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
      {messages.length === 0 && (
        <p className="text-sm text-muted">Ask a question about booking, packages, or payments.</p>
      )}
      {messages.map((message) => (
        <AIMessageBubble
          key={message.id}
          message={message}
          onRate={message.role === 'ASSISTANT' ? (rating) => onRate(message.id, rating) : undefined}
        />
      ))}
      {showSuggestions && (
        <AISuggestions questions={suggestions} disabled={pending} onPick={onPick} />
      )}
      {pending && <AITypingIndicator />}
      {!pending && (
        <AIChatCards
          cards={cards}
          draft={bookingDraft}
          pending={pending}
          onChooseVenue={onChooseVenue}
          onChoosePackage={onChoosePackage}
          onChooseSlot={onChooseSlot}
          onEdit={onEdit}
          onContinue={onContinue}
        />
      )}
      <div ref={endRef} />
    </div>
  );
}
