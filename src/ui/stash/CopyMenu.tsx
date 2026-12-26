import type { Stash, StashFile } from '../../types';
import { Icon } from '../shared/icons';
import { Menu, MenuItem, MenuLine } from '../shared/Menu';
import { copy } from '../shared/copy';
import { copyable, copyAll, copyCurl, copyFile, copyForAgent, copyLink, copyRaw } from './copies';

interface Props {
  stash: Stash;
  /** The file the reader has in front. */
  file: StashFile | undefined;
}

/** Everything one can take from a stash. Also at the start of the phone's "…". */
export function CopyItems({ stash, file }: Props) {
  const text = copyable(file);
  return (
    <>
      {text && (
        <MenuItem hint={<bdi>{text.filename}</bdi>} onSelect={() => copyFile(text)}>
          Copy file
        </MenuItem>
      )}
      {stash.files.length > 1 && (
        <MenuItem hint={`${stash.files.length} files`} onSelect={() => copyAll(stash)}>
          Copy whole stash
        </MenuItem>
      )}
      <MenuItem
        title="One sentence that tells an agent which stash to read"
        onSelect={() => copyForAgent(stash)}
      >
        Copy for agent
      </MenuItem>
      <MenuLine />
      <MenuItem hint={stash.id.slice(0, 8)} onSelect={() => copy(stash.id, 'ID')}>
        Copy ID
      </MenuItem>
      <MenuItem onSelect={() => copyLink(stash)}>Copy link</MenuItem>
      {file && <MenuItem onSelect={() => copyRaw(stash, file)}>Copy raw link</MenuItem>}
      <MenuItem onSelect={() => copyCurl(stash)}>Copy cURL</MenuItem>
    </>
  );
}

export function CopyMenu({ stash, file }: Props) {
  const text = copyable(file);
  return (
    <div className="t-split">
      <button
        type="button"
        title={text ? `Copy ${text.filename}` : 'Copy link'}
        onClick={() => (text ? copyFile(text) : copyLink(stash))}
      >
        <Icon name="copy" /> Copy
      </button>
      <Menu
        label="More to copy"
        side="right"
        className="sp-copy"
        button={(props) => (
          <button {...props}>
            <Icon name="down" size={14} />
          </button>
        )}
      >
        <CopyItems stash={stash} file={file} />
      </Menu>
    </div>
  );
}
