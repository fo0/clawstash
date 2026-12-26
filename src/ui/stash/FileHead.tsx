import type { StashFile } from '../../types';
import { isBinaryFile } from '../../utils/attachment';
import { downloadStashFile, fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';
import { to } from '../app/useRoute';
import { copy } from '../shared/copy';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import { copyFile, rawPath } from './copies';

/** Name of a file above its text, with what one does to a single file. */
export function FileHead({ id, file }: { id: string; file: StashFile }) {
  const { filename: name } = file;
  const text = !isBinaryFile(file);
  return (
    <header className="sp-file-head">
      <b className="t-cut" dir="auto" title={name}>
        {name}
      </b>
      <span className="t-icons">
        {text && (
          <button
            type="button"
            className="t-ib"
            aria-label={`Copy ${name}`}
            title="Copy file"
            onClick={() => copyFile(file)}
          >
            <Icon name="copy" size={15} />
          </button>
        )}
        <Menu
          label={`More for ${name}`}
          side="right"
          button={(props) => (
            <button {...props} className="t-ib">
              <Icon name="dots" size={15} />
            </button>
          )}
        >
          <MenuItem hint={formatBytes(fileDataSize(file))} onSelect={() => downloadStashFile(file)}>
            Download
          </MenuItem>
          <MenuItem onSelect={() => copy(location.origin + rawPath(id, name), 'raw link')}>
            Copy raw link
          </MenuItem>
          {text && <MenuItem to={to.stash(id, { tab: 'source', file: name })}>Source</MenuItem>}
        </Menu>
      </span>
    </header>
  );
}
