/**
 * A small round mark, always with a word: `<Dot label="Changed" />`. `live`
 * pulses in green, for something that is running now.
 */
export function Dot({ label, live }: { label: string; live?: boolean }) {
  return (
    <span className={live ? 't-dot t-live' : 't-dot'} role="img" aria-label={label} title={label} />
  );
}
