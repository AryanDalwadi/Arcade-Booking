export function AIChatHeader({
  onClose,
  onClear,
  onNew,
  disabled,
}: {
  onClose: () => void;
  onClear: () => void;
  onNew: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
      <div>
        <p className="font-display text-lg tracking-wide text-ink">Arcade assistant</p>
        <p className="text-xs text-muted">Booking help for Neon Arcade</p>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" disabled={disabled} onClick={onNew} className="text-xs text-muted hover:text-mint disabled:opacity-50">New</button>
        <button type="button" disabled={disabled} onClick={onClear} className="text-xs text-muted hover:text-mint disabled:opacity-50">Clear</button>
        <button type="button" onClick={onClose} aria-label="Close chat" className="rounded-full border border-line px-2 py-1 text-sm text-muted hover:text-ink">
          ×
        </button>
      </div>
    </div>
  );
}
