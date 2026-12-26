import { useState, type KeyboardEvent } from 'react';
import type { DayBar } from './access';

/** A day with one call is not a tower. */
const LEAST = 3;

/**
 * Calls per day as thin bars. What a bar says stands below while the pointer or
 * the arrow keys are on it. The look of `settings/Bars`, whose style sheet
 * belongs to the settings.
 */
export function DayBars({ label, bars }: { label: string; bars: readonly DayBar[] }) {
  const [at, setAt] = useState<number | null>(null);
  const last = bars.length - 1;
  const on = at === null ? null : Math.min(at, last);
  const now = bars[on ?? last];
  if (!now) return null;
  const most = Math.max(LEAST, ...bars.map(({ value }) => value));

  const move = (event: KeyboardEvent) => {
    const here = on ?? last;
    const next = {
      ArrowLeft: here - 1,
      ArrowDown: here - 1,
      ArrowRight: here + 1,
      ArrowUp: here + 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    setAt(Math.min(last, Math.max(0, next)));
  };
  return (
    <div className="sd-chart">
      <div
        className="sd-bars"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={on ?? last}
        aria-valuetext={now.says}
        onKeyDown={move}
        onFocus={() => setAt((it) => it ?? last)}
        onBlur={() => setAt(null)}
        // A finger always leaves; its bar stays until something else is touched.
        onPointerLeave={({ pointerType }) => pointerType === 'mouse' && setAt(null)}
      >
        {bars.map(({ key, value }, index) => (
          <span
            key={key}
            className={`sd-bar ${value ? '' : 'off'} ${index === on ? 'on' : ''}`}
            onPointerEnter={() => setAt(index)}
          >
            <i style={{ height: `${(value / most) * 100}%` }} />
          </span>
        ))}
      </div>
      <p className="sd-axis" aria-hidden="true">
        <span>{bars[0]!.day}</span>
        {on === null ? <span>{label}</span> : <b>{now.says}</b>}
        <span>today</span>
      </p>
    </div>
  );
}
