import type { ReactNode } from 'react';
import { Icon } from './icons';

/**
 * A number without a keyboard: minus, value, plus. The arrow keys do the same.
 *
 *     <Stepper label="Every" value={hours} steps={[1, 6, 12, 24]} onChange={setHours}
 *       show={(n) => `${n} h`} />
 *     <Stepper label="Section" value={at} min={1} max={8} onChange={jump}
 *       show={(n) => `${n}/8`} icons={['left', 'right']} />
 *
 * With `steps` it walks along the list, else by 1 between `min` and `max`.
 */
interface Props {
  label: string;
  value: number;
  onChange: (value: number) => void;
  steps?: readonly number[];
  min?: number;
  max?: number;
  show?: (value: number) => ReactNode;
  icons?: readonly ['minus' | 'left', 'plus' | 'right'];
  disabled?: boolean;
}

export function Stepper(props: Props) {
  const { label, value, onChange, steps, min = 0, max = Infinity, show = String } = props;
  const { icons = ['minus', 'plus'], disabled } = props;
  // A value between two steps goes to its neighbours, not to the start.
  const lower = steps ? steps.filter((step) => step < value).at(-1) : value - 1;
  const higher = steps ? steps.find((step) => step > value) : value + 1;
  const less = lower !== undefined && lower >= min ? lower : undefined;
  const more = higher !== undefined && higher <= max ? higher : undefined;
  const words = icons[0] === 'left' ? ['Previous', 'Next'] : ['Less', 'More'];
  const button = (next: number | undefined, icon: (typeof icons)[number], word: string) => (
    <button
      type="button"
      className="t-step"
      aria-label={`${word}: ${label}`}
      title={word}
      // Not `disabled`: at the end the focus would fall out of the page.
      aria-disabled={disabled || next === undefined}
      onClick={() => !disabled && next !== undefined && onChange(next)}
    >
      <Icon name={icon} size={14} />
    </button>
  );
  return (
    <div role="group" aria-label={label} className="t-stepper">
      {button(less, icons[0], words[0]!)}
      <b aria-live="polite">{show(value)}</b>
      {button(more, icons[1], words[1]!)}
    </div>
  );
}
