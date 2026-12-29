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

/** How the page is shown; a menu where the row has no room for all four. */
export function Views({ tight }: { tight: boolean }) {
  const view = pageView.use();
  if (!tight)
    return <Seg small label="View" value={view} options={VIEWS} onChange={pageView.set} />;
  const now = VIEWS.find((it) => it.value === view)!;
  return (
    <Menu
      label="View"
      worded
      side="right"
      button={(props) => (
        <button {...props} className="t-btn ghost sp-view-pick" title={`View: ${now.title}`}>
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
