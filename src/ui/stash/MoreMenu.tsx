import type { Stash, StashFile } from '../../types';
import { downloadStashFile, fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';
import { useApp } from '../app/store';
import { to } from '../app/useRoute';
import { Icon } from '../shared/icons';
import { Menu, MenuItem, MenuLine } from '../shared/Menu';
import { SureItem } from '../shared/Sure';
import { BackupItems } from './BackupItems';
import { downloadAll } from './copies';
import { CopyItems } from './CopyMenu';
import { editRoute } from './EditLink';
import { archive, lineNumbers, remove, wrapLines } from './useStash';

interface Props {
  stash: Stash;
  /** The file the reader has in front. */
  file: StashFile | undefined;
}

/** "…": what is done to a stash seldom. On the phone it holds Edit and the copies too. */
export function MoreMenu({ stash, file }: Props) {
  const { width, favorites, toggleFavorite } = useApp();
  const phone = width === 'phone';
  const wrap = wrapLines.use() === 'true';
  const numbers = lineNumbers.use() === 'true';
  const several = stash.files.length > 1;

  const removeIt = async () => {
    await remove(stash);
    if (favorites.has(stash.id)) toggleFavorite(stash.id);
  };

  return (
    <Menu
      label="More"
      side="right"
      button={(props) => (
        <button {...props} className="t-ib">
          <Icon name="dots" />
        </button>
      )}
    >
      {phone && (
        <>
          <MenuItem to={editRoute(stash.id)}>Edit</MenuItem>
          <MenuLine />
          <CopyItems stash={stash} file={file} />
          <MenuLine />
        </>
      )}
      <MenuItem to={to.fresh({ from: stash.id })}>Duplicate</MenuItem>
      {file && (
        <MenuItem hint={formatBytes(fileDataSize(file))} onSelect={() => downloadStashFile(file)}>
          Download file
        </MenuItem>
      )}
      {several && (
        <MenuItem title="All files in one text" onSelect={() => downloadAll(stash)}>
          Download all
        </MenuItem>
      )}
      <MenuLine />
      <MenuItem on={wrap} stays onSelect={() => wrapLines.set(wrap ? 'false' : 'true')}>
        Wrap long lines
      </MenuItem>
      <MenuItem on={numbers} stays onSelect={() => lineNumbers.set(numbers ? 'false' : 'true')}>
        Line numbers
      </MenuItem>
      <BackupItems stash={stash} />
      <MenuLine />
      <MenuItem
        hint={phone ? undefined : 'a'}
        onSelect={() => void archive(stash, !stash.archived)}
      >
        {stash.archived ? 'Unarchive' : 'Archive'}
      </MenuItem>
      <SureItem title="Deletes all versions, too" onSure={() => void removeIt()}>
        Delete
      </SureItem>
    </Menu>
  );
}
