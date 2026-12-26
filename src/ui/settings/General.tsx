import { startSetting, themeSetting, type StartView, type Theme } from '../app/theme';
import { Seg } from '../shared/Seg';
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

/** Each choice counts at once and only for this browser. */
export function GeneralPage() {
  const theme = themeSetting.use();
  const start = startSetting.use();
  return (
    <div className="se-form">
      <div className="se-row" title="Only in this browser">
        <span>Theme</span>
        <Seg label="Theme" value={theme} options={THEMES} onChange={themeSetting.set} />
      </div>
      <div className="se-row" title="Only in this browser">
        <span>Starts with</span>
        <Seg label="Starts with" value={start} options={STARTS} onChange={startSetting.set} />
      </div>
    </div>
  );
}
