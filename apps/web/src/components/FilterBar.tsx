import type { ReactNode } from 'react';
import { cx, fieldClass, inputClass, Select } from './ui';

type SelectOption = { value: string; label: string };

export function FilterBar({
  children,
}: {
  children?: ReactNode;
}) {
  return (
    <section className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-panel p-3 shadow-[0_0_0_1px_#8b5cf614]">
      {children}
    </section>
  );
}

export function FilterField({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={cx(fieldClass, wide ? 'min-w-[14rem] flex-[1_1_14rem] max-w-xs' : 'w-[11.5rem] max-w-full')}>
      {label}
      {children}
    </label>
  );
}

export function FilterTextInput({
  label,
  value,
  onChange,
  placeholder,
  wide = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  wide?: boolean;
}) {
  return (
    <FilterField label={label} wide={wide}>
      <input
        className={inputClass}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </FilterField>
  );
}

export function FilterSelect({
  label,
  value,
  onChange,
  options,
  wide = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  wide?: boolean;
}) {
  return (
    <FilterField label={label} wide={wide}>
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </Select>
    </FilterField>
  );
}
