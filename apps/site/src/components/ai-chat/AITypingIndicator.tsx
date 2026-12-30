export function AITypingIndicator() {
  return (
    <div className="flex items-center gap-2 px-1 text-sm text-muted" aria-live="polite">
      <span className="flex gap-1">
        <span className="size-1.5 animate-pulse rounded-full bg-mint" />
        <span className="size-1.5 animate-pulse rounded-full bg-mint [animation-delay:120ms]" />
        <span className="size-1.5 animate-pulse rounded-full bg-mint [animation-delay:240ms]" />
      </span>
      Assistant is thinking…
    </div>
  );
}
