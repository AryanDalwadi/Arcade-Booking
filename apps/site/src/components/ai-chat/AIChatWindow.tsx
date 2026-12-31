import { AIChatHeader } from './AIChatHeader';
import { AIChatInput } from './AIChatInput';
import { AIMessageList } from './AIMessageList';
import type { AiBookingDraft, AiChatCard, AiMessage } from '@arcade/contracts';

export function AIChatWindow({
  messages,
  suggestions,
  showSuggestions,
  draft,
  pending,
  error,
  cards,
  bookingDraft,
  onDraft,
  onSend,
  onPick,
  onClose,
  onClear,
  onNew,
  onRetry,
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
  draft: string;
  pending: boolean;
  error: string;
  cards: AiChatCard[];
  bookingDraft: AiBookingDraft;
  onDraft: (value: string) => void;
  onSend: () => void;
  onPick: (question: string) => void;
  onClose: () => void;
  onClear: () => void;
  onNew: () => void;
  onRetry: () => void;
  onRate: (messageId: string, rating: 'HELPFUL' | 'NOT_HELPFUL') => void;
  onChooseVenue: (venueId: string, name: string) => void;
  onChoosePackage: (packageCode: string, name: string) => void;
  onChooseSlot: (clock: string) => void;
  onEdit: () => void;
  onContinue: () => void;
}) {
  return (
    <section
      role="dialog"
      aria-label="Arcade assistant"
      className="fixed inset-x-3 bottom-24 z-40 flex h-[min(34rem,calc(100vh-8rem))] flex-col overflow-hidden rounded-3xl border border-line bg-panel shadow-xl sm:inset-x-auto sm:right-5 sm:w-[26rem]"
    >
      <AIChatHeader onClose={onClose} onClear={onClear} onNew={onNew} disabled={pending} />
      <AIMessageList
        messages={messages}
        suggestions={suggestions}
        showSuggestions={showSuggestions}
        pending={pending}
        cards={cards}
        bookingDraft={bookingDraft}
        onPick={onPick}
        onRate={onRate}
        onChooseVenue={onChooseVenue}
        onChoosePackage={onChoosePackage}
        onChooseSlot={onChooseSlot}
        onEdit={onEdit}
        onContinue={onContinue}
      />
      {error && (
        <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-sm text-danger">
          <p>{error}</p>
          <button type="button" onClick={onRetry} className="shrink-0 text-mint hover:underline">Retry</button>
        </div>
      )}
      <AIChatInput value={draft} disabled={pending} onChange={onDraft} onSend={onSend} />
    </section>
  );
}
