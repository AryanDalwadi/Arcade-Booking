import type { Machine } from '@arcade/contracts';
import { useId, type ReactNode, type SelectHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';

export function cx(...parts: Array<string | false | undefined>) {
  return parts.filter(Boolean).join(' ');
}

export const fieldClass = 'grid gap-1 text-xs text-mist';
export const inputClass = 'w-full rounded border border-line bg-input px-3 py-2 text-sm text-white outline-none transition focus:border-mint';

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg className={cx('size-4 shrink-0', className)} viewBox="0 0 20 20" fill="none" aria-hidden>
      <path
        d="M5 8l5 5 5-5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Native select with a visible chevron (browser default arrow is often hidden in dark themes).
 */
export function Select({
  className,
  wrapperClassName,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { wrapperClassName?: string }) {
  return (
    <div className={cx('relative min-w-0', wrapperClassName ?? 'w-full')}>
      <select
        className={cx(
          inputClass,
          'cursor-pointer appearance-none pr-10',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <span
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted"
        aria-hidden
      >
        <ChevronDownIcon />
      </span>
    </div>
  );
}
export const panelClass = 'rounded-lg border border-line bg-panel p-4 shadow-[0_0_0_1px_#8b5cf614]';
export const tableWrapClass = `${panelClass} overflow-x-auto p-0`;
export const tableClass = 'w-full border-collapse text-left';
export const thClass = 'border-b border-line px-3 py-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint';
export const tdClass = 'border-b border-line px-3 py-2.5 text-[13px]';
export const noticeClass = 'rounded px-3 py-2 text-xs text-warn bg-warn/10';
export const errorClass = 'rounded px-3 py-2 text-xs text-danger bg-danger-strong/10';
export const textButtonClass = 'border-0 bg-transparent p-0 px-1 text-mint underline';
export const noteClass = 'm-0 text-xs leading-5 text-muted';
export const statusPillClass = 'font-display text-[10px] uppercase tracking-wide text-mint';
export const actionGroupClass = 'flex items-center gap-1';

export function primaryButtonClass(extra?: string) {
  return cx(
    'inline-flex items-center justify-center rounded border border-mint bg-mint px-3.5 py-2 text-sm font-semibold text-mint-ink transition enabled:hover:brightness-110 disabled:cursor-wait disabled:opacity-55',
    extra?.includes('w-full') ? undefined : 'w-fit justify-self-start',
    extra,
  );
}

/** Header/toolbar primary action — never full width. */
export function toolbarPrimaryButtonClass(extra?: string) {
  return primaryButtonClass(cx('shrink-0 whitespace-nowrap', extra));
}

export function secondaryButtonClass(extra?: string) {
  return cx(
    'inline-flex items-center justify-center rounded border border-line bg-input px-3.5 py-2 text-sm text-white transition enabled:hover:border-mint disabled:cursor-wait disabled:opacity-55',
    extra?.includes('w-full') ? undefined : 'w-fit justify-self-start',
    extra,
  );
}

export function dangerButtonClass(extra?: string) {
  return cx(
    'inline-flex items-center justify-center rounded border border-danger-strong/60 bg-danger-strong/15 px-3.5 py-2 text-sm text-danger transition enabled:hover:bg-danger-strong/25 disabled:cursor-wait disabled:opacity-55',
    extra?.includes('w-full') ? undefined : 'w-fit justify-self-start',
    extra,
  );
}

export type ActionIcon = 'manage' | 'edit' | 'delete' | 'view' | 'details' | 'modules' | 'profile' | 'remove' | 'approve' | 'reject' | 'cancel' | 'complete' | 'archive';

function ActionGlyph({ name }: { name: ActionIcon }) {
  const common = { className: 'size-4', viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true as const };
  if (name === 'edit') {
    return <svg {...common}><path d="M4 13.5V16h2.5L15 7.5 12.5 5 4 13.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M11.5 6 14 8.5" stroke="currentColor" strokeWidth="1.6" /></svg>;
  }
  if (name === 'delete' || name === 'remove') {
    return <svg {...common}><path d="M5 6.5h10M8 6.5V5h4v1.5M7 6.5l.6 8.5h4.8L13 6.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  }
  if (name === 'manage') {
    return <svg {...common}><path d="M4 6h12M4 10h12M4 14h8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><circle cx="15" cy="14" r="1.4" fill="currentColor" /></svg>;
  }
  if (name === 'modules') {
    return <svg {...common}><rect x="3.5" y="3.5" width="5.5" height="5.5" rx="1" stroke="currentColor" strokeWidth="1.6" /><rect x="11" y="3.5" width="5.5" height="5.5" rx="1" stroke="currentColor" strokeWidth="1.6" /><rect x="3.5" y="11" width="5.5" height="5.5" rx="1" stroke="currentColor" strokeWidth="1.6" /><rect x="11" y="11" width="5.5" height="5.5" rx="1" stroke="currentColor" strokeWidth="1.6" /></svg>;
  }
  if (name === 'profile') {
    return <svg {...common}><circle cx="10" cy="7" r="2.4" stroke="currentColor" strokeWidth="1.6" /><path d="M4.8 15.2c.8-2.3 2.6-3.4 5.2-3.4s4.4 1.1 5.2 3.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
  }
  if (name === 'approve' || name === 'complete') {
    return <svg {...common}><path d="M4.5 10.5 8 14l7.5-8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  }
  if (name === 'reject' || name === 'cancel') {
    return <svg {...common}><path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>;
  }
  if (name === 'archive') {
    return <svg {...common}><path d="M4 7h12v8.5H4V7Z" stroke="currentColor" strokeWidth="1.6" /><path d="M3.5 4.5h13V7h-13V4.5Z" stroke="currentColor" strokeWidth="1.6" /><path d="M8 11h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
  }
  return <svg {...common}><path d="M2.8 10s2.6-4.5 7.2-4.5S17.2 10 17.2 10s-2.6 4.5-7.2 4.5S2.8 10 2.8 10Z" stroke="currentColor" strokeWidth="1.6" /><circle cx="10" cy="10" r="1.8" stroke="currentColor" strokeWidth="1.6" /></svg>;
}

export function IconButton({
  label,
  icon,
  onClick,
  disabled,
  tone = 'default',
}: {
  label: string;
  icon: ActionIcon;
  onClick?: () => void;
  disabled?: boolean;
  tone?: 'default' | 'danger';
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex size-8 items-center justify-center rounded border transition disabled:cursor-wait disabled:opacity-45',
        tone === 'danger'
          ? 'border-danger-strong/40 bg-danger-strong/10 text-danger hover:border-danger-strong'
          : 'border-line bg-input text-mint hover:border-mint',
      )}
    >
      <ActionGlyph name={icon} />
    </button>
  );
}

export function IconLink({
  label,
  icon,
  to,
}: {
  label: string;
  icon: ActionIcon;
  to: string;
}) {
  return (
    <Link
      to={to}
      aria-label={label}
      title={label}
      className="inline-flex size-8 items-center justify-center rounded border border-line bg-input text-mint no-underline transition hover:border-mint"
    >
      <ActionGlyph name={icon} />
    </Link>
  );
}

function CheckIcon() {
  return (
    <svg className="size-3.5" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M3.5 8.5 6.5 11.5 12.5 4.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AppCheckbox({
  checked,
  disabled,
  onChange,
  id,
  'aria-label': ariaLabel,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
  id?: string;
  'aria-label'?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange?.(!checked);
      }}
      className={cx(
        'flex size-5 shrink-0 items-center justify-center rounded border-2 transition',
        checked
          ? 'border-mint bg-mint text-mint-ink shadow-[0_0_0_1px_rgba(92,255,200,0.35)]'
          : 'border-mint/60 bg-input text-transparent hover:border-mint',
        disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer',
      )}
    >
      <span className={checked ? 'opacity-100' : 'opacity-0'}>
        <CheckIcon />
      </span>
    </button>
  );
}

export function CheckboxField({
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const inputId = useId();
  return (
    <div className="grid gap-1">
      <div className="flex items-start gap-3">
        <AppCheckbox
          id={inputId}
          checked={checked}
          disabled={disabled}
          onChange={onChange}
          aria-label={label}
        />
        <label
          htmlFor={inputId}
          className={cx(
            'cursor-pointer select-none pt-px text-sm text-white',
            disabled && 'cursor-not-allowed opacity-50',
          )}
        >
          {label}
        </label>
      </div>
      {hint && <p className="m-0 pl-8 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Read-only table cell — not an input (use CheckboxField in edit dialogs). */
export function BooleanCell({
  value,
  trueLabel = 'Yes',
  falseLabel = 'No',
}: {
  value: boolean;
  trueLabel?: string;
  falseLabel?: string;
}) {
  return (
    <span className={value ? 'text-mint' : 'text-muted'} aria-label={value ? trueLabel : falseLabel}>
      {value ? trueLabel : falseLabel}
    </span>
  );
}

export function ActiveStatusCell({ active }: { active: boolean }) {
  return (
    <BooleanCell value={active} trueLabel="Active" falseLabel="Inactive" />
  );
}

export function PageTitle({ eyebrow, title, action }: {
  eyebrow: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 flex-1">
        <span className="font-display text-[11px] tracking-[0.22em] text-mint">{eyebrow}</span>
        <h1 className="mt-1 mb-0 text-[clamp(22px,3vw,32px)] uppercase tracking-[-0.03em]">{title}</h1>
      </div>
      {action ? <div className="shrink-0 self-end">{action}</div> : null}
    </header>
  );
}

const messageTone: Record<'loading' | 'error' | 'empty' | 'success', string> = {
  loading: 'border-violet/50',
  error: 'border-danger-strong/50 text-danger',
  empty: 'border-dashed',
  success: 'border-mint/40',
};

export function ResourceMessage({ kind, children }: {
  kind: 'loading' | 'error' | 'empty' | 'success';
  children: ReactNode;
}) {
  return (
    <div
      className={cx('my-3 rounded-md border border-line bg-panel px-3 py-3 text-mist', messageTone[kind])}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}

const machineStatusClass: Record<string, string> = {
  active: 'text-mint',
  maintenance: 'text-danger-strong',
  retired: 'text-muted',
};

export function MachineCard({ machine }: { machine: Machine }) {
  return (
    <article className="flex gap-4 rounded-md border border-[#2b2e45] bg-[#101322] p-3.5">
      <div className="grid min-h-[82px] w-[76px] place-items-center border border-[#634ee0] bg-[radial-gradient(circle,#663fd844,#101225)] font-display text-[23px] font-bold text-mint">
        {machine.name.slice(0, 2).toUpperCase()}
      </div>
      <div>
        <span className="text-[11px] text-muted">ARCADE MACHINE</span>
        <h3 className="my-1">{machine.name}</h3>
        <b className={cx('text-[10px]', machineStatusClass[machine.status.toLowerCase()] ?? 'text-mint')}>
          {machine.status}
        </b>
      </div>
    </article>
  );
}

export function BrandMark({ label, compactOnNarrow = false }: { label: string; compactOnNarrow?: boolean }) {
  return (
    <div className={cx(
      'flex items-center gap-2.5 font-display font-bold tracking-[0.06em]',
      compactOnNarrow && 'max-lg:justify-center max-lg:text-[0px]',
    )}>
      <span className="brand-mark grid size-9 place-items-center bg-mint text-void-deep">NA</span>
      {label}
    </div>
  );
}
