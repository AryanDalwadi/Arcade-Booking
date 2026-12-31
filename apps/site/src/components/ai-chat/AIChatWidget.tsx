import { useNavigate } from 'react-router-dom';
import { useAIChat } from '../../hooks/useAIChat';
import { AIChatWindow } from './AIChatWindow';

export function AIChatWidget() {
  const chat = useAIChat();
  const navigate = useNavigate();

  return (
    <>
      {chat.open && (
        <AIChatWindow
          messages={chat.messages}
          suggestions={chat.suggestions}
          showSuggestions={chat.showSuggestions}
          draft={chat.draft}
          pending={chat.pending}
          error={chat.error}
          cards={chat.cards}
          bookingDraft={chat.bookingDraft}
          onDraft={chat.setDraft}
          onSend={() => void chat.send(chat.draft)}
          onPick={(question) => void chat.send(question)}
          onClose={() => chat.setOpen(false)}
          onClear={() => void chat.clearConversation()}
          onNew={() => void chat.startNew()}
          onRetry={chat.retry}
          onRate={(messageId, rating) => void chat.rate(messageId, rating)}
          onChooseVenue={chat.chooseVenue}
          onChoosePackage={chat.choosePackage}
          onChooseSlot={chat.chooseSlot}
          onEdit={() => {
            chat.setOpen(false);
            navigate('/book?mode=party');
          }}
          onContinue={() => {
            void chat.continueToBooking().then((ok) => {
              if (!ok) return;
              chat.setOpen(false);
              navigate('/book?mode=party');
            });
          }}
        />
      )}
      <button
        type="button"
        aria-label={chat.open ? 'Close chat' : 'Open chat'}
        onClick={() => chat.setOpen((current) => !current)}
        className="fixed right-4 bottom-4 z-40 flex size-14 items-center justify-center rounded-full bg-violet text-white shadow-xl hover:brightness-110"
      >
        {chat.open ? (
          <span className="text-2xl leading-none">×</span>
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 fill-none stroke-current stroke-2">
            <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6A2.5 2.5 0 0 1 16.5 15H12l-4 4v-4H7.5A2.5 2.5 0 0 1 5 12.5z" />
          </svg>
        )}
      </button>
    </>
  );
}
