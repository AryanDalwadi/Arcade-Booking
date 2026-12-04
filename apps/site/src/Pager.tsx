import { useEffect, useState } from 'react';

const PAGE_SIZES = [5, 10, 15] as const;

export function useListPage(total: number, resetKey: string) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, totalPages);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  useEffect(() => {
    setPage((value) => Math.min(value, totalPages));
  }, [totalPages]);

  return {
    page: current,
    pageSize,
    totalPages,
    start: (current - 1) * pageSize,
    setPage,
    setPageSize(size: number) {
      setPageSize(size);
      setPage(1);
    },
  };
}

export function ListPager({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  if (total === 0) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = (page - 1) * pageSize;
  const end = Math.min(total, start + pageSize);
  return (
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <p className="text-sm text-muted">{start + 1}–{end} of {total}</p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="Rows per page">
          <span className="pr-1 text-sm text-muted">Per page</span>
          {PAGE_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              aria-pressed={size === pageSize}
              onClick={() => onPageSize(size)}
              className={`rounded-full px-3 py-1 text-sm ${size === pageSize ? 'bg-violet text-white' : 'border border-line text-muted hover:text-ink'}`}
            >
              {size}
            </button>
          ))}
        </div>
        <button type="button" className={stepClass} disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        {pageNumbers(page, totalPages).map((item, index) => (
          item === 'gap' ? (
            <span key={`gap-${index}`} className="px-1 text-sm text-muted">…</span>
          ) : (
            <button
              key={item}
              type="button"
              aria-current={item === page ? 'page' : undefined}
              onClick={() => onPage(item)}
              className={`min-w-8 rounded-full px-2 py-1 text-sm ${item === page ? 'bg-mint font-semibold text-mint-ink' : 'text-muted hover:text-ink'}`}
            >
              {item}
            </button>
          )
        ))}
        <button type="button" className={stepClass} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

const stepClass = 'rounded-full border border-line px-3 py-1 text-sm text-ink disabled:opacity-40';

function pageNumbers(page: number, total: number) {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const items: Array<number | 'gap'> = [1];
  const left = Math.max(2, page - 1);
  const right = Math.min(total - 1, page + 1);
  if (left > 2) items.push('gap');
  for (let number = left; number <= right; number += 1) items.push(number);
  if (right < total - 1) items.push('gap');
  items.push(total);
  return items;
}
