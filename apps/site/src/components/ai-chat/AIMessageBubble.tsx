import type { AiMessage } from '@arcade/contracts';

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function AIMessageBubble({
  message,
  onRate,
}: {
  message: AiMessage;
  onRate?: (rating: 'HELPFUL' | 'NOT_HELPFUL') => void;
}) {
  const mine = message.role === 'USER';
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] rounded-3xl px-4 py-3 ${mine ? 'bg-violet text-white' : 'border border-line bg-void text-ink'}`}>
        <p className="whitespace-pre-wrap text-sm leading-6">{message.message}</p>
        <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-muted">
          <span>{formatTime(message.createdAt)}</span>
          {!mine && onRate && message.id !== 'welcome' && (
            <span className="flex gap-2">
              <button type="button" className="hover:text-mint" onClick={() => onRate('HELPFUL')}>Helpful</button>
              <button type="button" className="hover:text-pink" onClick={() => onRate('NOT_HELPFUL')}>Not helpful</button>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
