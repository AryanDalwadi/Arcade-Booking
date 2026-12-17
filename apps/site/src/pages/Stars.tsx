export function StarRow(props: { value: number }) {
  const filled = Math.round(props.value);
  return (
    <span className="tracking-wide text-warn" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((star) => (
        <span key={star} className={star <= filled ? '' : 'opacity-25'}>★</span>
      ))}
    </span>
  );
}
