import { MAX_STATE } from './form';

interface Props {
  value: string;
  /** The first sentence of the page, which stands there while nobody wrote one. */
  hint: string;
  onChange: (value: string) => void;
}

/** One sentence on what is true now, above the text. */
export function StateField({ value, hint, onChange }: Props) {
  return (
    <label
      className="ed-state"
      title="One or two sentences on what is true now. Every list and every agent shows it first."
    >
      <span>How it stands</span>
      <input
        dir="auto"
        value={value}
        maxLength={MAX_STATE}
        placeholder={hint || 'One sentence'}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
