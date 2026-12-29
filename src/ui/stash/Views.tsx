import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import { Seg } from '../shared/Seg';
import { pageView, type PageView } from './useStash';

const VIEWS: { value: PageView; label: string; title: string }[] = [
  { value: 'auto', label: 'Auto', title: 'One file, as wide as suits it' },
  { value: 'single', label: 'Single', title: 'One file in a narrow column' },
  { value: 'full', label: 'Full', title: 'One file over the whole width' },
  { value: 'split', label: 'Split', title: 'All files in two columns, pages turn' },
];

/** Narrower than this, in pixels, the row has no room for all four; Split brings its pager. */
const TIGHT = 800;
const TIGHT_SPLIT = 940;

/** How the page is shown; a menu where the row is tight. `room` is its width, once that is known. */
export function Views({ room = Infinity }: { room?: number }) {
  const view = pageView.use();
  const tight = room < (view === 'split' ? TIGHT_SPLIT : TIGHT);
  if (!tight)
    return <Seg small label="View" value={view} options={VIEWS} onChange={pageView.set} />;
  const now = VIEWS.find((it) => it.value === view)!;
  return (
    <Menu
      label="View"
      worded
      side="right"
      button={(props) => (
        <button
          {...props}
          className="t-btn ghost sp-view-pick"
          title={`View: ${now.title}`}
          // Split may put this in the place of the button that was pressed (`keepFocus.ts`).
          data-focus={`View ${view}`}
        >
          {now.label} <Icon name="down" size={14} />
        </button>
      )}
    >
      {VIEWS.map(({ value, label, title }) => (
        <MenuItem key={value} on={value === view} hint={title} onSelect={() => pageView.set(value)}>
          {label}
        </MenuItem>
      ))}
    </Menu>
  );
}
