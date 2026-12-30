import type { FormEvent, KeyboardEvent } from 'react';

export function AIChatInput({
  value,
  disabled,
  onChange,
  onSend,
}: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
}) {
  function submit(event: FormEvent) {
    event.preventDefault();
    onSend();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSend();
    }
  }

  return (
    <form onSubmit={submit} className="border-t border-line p-3">
      <label className="sr-only" htmlFor="ai-chat-input">Message</label>
      <textarea
        id="ai-chat-input"
        rows={2}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Ask about booking, packages, or payments"
        className="w-full resize-none rounded-2xl border border-line bg-void px-3 py-3 text-sm text-ink outline-none focus:border-violet"
      />
      <div className="mt-2 flex items-center justify-between gap-3">
        <p className="text-[11px] text-muted">Enter to send · Shift + Enter for a new line</p>
        <button
          type="submit"
          disabled={disabled || !value.trim()}
          className="rounded-full bg-violet px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Send
        </button>
      </div>
    </form>
  );
}
