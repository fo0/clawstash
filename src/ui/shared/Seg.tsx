import type { ReactNode } from 'react';

/**
 * One of a few, all visible: map or table, page or source.
 *
 *     <Seg label="View" value={view} onChange={setView}
 *       options={[{ value: 'map', label: 'Map' }, { value: 'table', label: 'Table' }]} />
 *
 * `small` is the 28 px one for rows of tools. More than five, or long words: a `Menu`.
 */
interface Props<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode; title?: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  small?: boolean;
  className?: string;
}

export function Seg<T extends string>(props: Props<T>) {
  const { label, value, options, onChange, small, className } = props;
  return (
    <div
      role="group"
      aria-label={label}
      className={`t-seg ${small ? 't-small' : ''} ${className ?? ''}`}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          // The same button on the screen it leads to takes the focus (`keepFocus.ts`).
          data-focus={`${label} ${option.value}`}
          className={option.value === value ? 't-seg-b on' : 't-seg-b'}
          title={option.title}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
