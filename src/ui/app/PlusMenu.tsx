import { useRef } from 'react';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import { begin } from './begin';
import { to } from './route';
import { say } from './toast';

const NO_TEXT = 'Clipboard is empty or blocked';

async function fromClipboard(): Promise<void> {
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    // Refused by the reader or by the browser (no HTTPS): the same notice.
  }
  if (text.trim()) begin({ text });
  else say(NO_TEXT);
}

export function PlusMenu() {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <Menu
        label="New stash"
        side="right"
        button={(props) => (
          <button {...props} className="t-ib">
            <Icon name="plus" />
          </button>
        )}
      >
        <MenuItem to={to.fresh()}>New stash</MenuItem>
        <MenuItem onSelect={() => picker.current?.click()}>From files</MenuItem>
        <MenuItem onSelect={() => void fromClipboard()}>From clipboard</MenuItem>
      </Menu>
      {/* Outside the menu, which is gone while the files are picked. */}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label="From files"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Otherwise the same file cannot be picked twice.
          event.target.value = '';
          if (files.length) begin({ files });
        }}
      />
    </>
  );
}
