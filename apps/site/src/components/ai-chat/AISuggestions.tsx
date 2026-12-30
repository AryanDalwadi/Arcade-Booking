export function AISuggestions({
  questions,
  disabled,
  onPick,
}: {
  questions: string[];
  disabled?: boolean;
  onPick: (question: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {questions.map((question) => (
        <button
          key={question}
          type="button"
          disabled={disabled}
          onClick={() => onPick(question)}
          className="rounded-full border border-line px-3 py-1.5 text-left text-xs text-muted hover:border-mint hover:text-ink disabled:opacity-50"
        >
          {question}
        </button>
      ))}
    </div>
  );
}
