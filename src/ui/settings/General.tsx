import { useState, type FormEvent } from 'react';
import { startSetting, themeSetting, type StartView, type Theme } from '../app/theme';
import { Seg } from '../shared/Seg';
import type { PageProps } from './names';
import { Tile } from './Tile';

const THEMES: { value: Theme; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];
const STARTS: { value: StartView; label: string }[] = [
  { value: 'map', label: 'Map' },
  { value: 'table', label: 'Table' },
];

/** The words for what is chosen in this browser. */
function useChosen() {
  const theme = themeSetting.use();
  const start = startSetting.use();
  return {
    theme: THEMES.find(({ value }) => value === theme)?.label,
    start: STARTS.find(({ value }) => value === start)?.label,
  };
}

export function GeneralLine() {
  const { theme, start } = useChosen();
  return `${theme}, starts with ${start}`;
}

export function GeneralTile() {
  const { theme, start } = useChosen();
  return (
    <Tile area="general">
      <dl className="se-facts">
        <div>
          <dt>Theme</dt>
          <dd>{theme}</dd>
        </div>
        <div>
          <dt>Starts with</dt>
          <dd>{start}</dd>
        </div>
      </dl>
    </Tile>
  );
}

interface Choice {
  theme: Theme;
  start: StartView;
}

/** Staged like the other settings; only for this browser. Who leaves without Save drops it. */
export function GeneralPage({ active }: PageProps) {
  const saved: Choice = { theme: themeSetting.use(), start: startSetting.use() };
  const [edits, setEdits] = useState<Partial<Choice>>({});
  if (!active && Object.keys(edits).length > 0) setEdits({});
  const { theme, start } = { ...saved, ...edits };
  const dirty = theme !== saved.theme || start !== saved.start;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    themeSetting.set(theme);
    startSetting.set(start);
    setEdits({});
  };
  return (
    <form className="se-form" aria-label="General" onSubmit={submit}>
      <div className="se-row" title="Only in this browser">
        <span>Theme</span>
        <Seg
          label="Theme"
          value={theme}
          options={THEMES}
          onChange={(value) => setEdits({ ...edits, theme: value })}
        />
      </div>
      <div className="se-row" title="Only in this browser">
        <span>Starts with</span>
        <Seg
          label="Starts with"
          value={start}
          options={STARTS}
          onChange={(value) => setEdits({ ...edits, start: value })}
        />
      </div>
      {dirty && (
        <div className="t-foot">
          <button type="button" className="t-btn" onClick={() => setEdits({})}>
            Cancel
          </button>
          <button type="submit" className="t-btn main">
            Save
          </button>
        </div>
      )}
    </form>
  );
}
