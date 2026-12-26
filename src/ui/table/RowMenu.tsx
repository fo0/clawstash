import type { StashRow } from '../../types';
import { to } from '../app/route';
import { Icon } from '../shared/icons';
import { Menu, MenuItem, MenuLine } from '../shared/Menu';
import { SureItem } from '../shared/Sure';

interface Props {
  row: StashRow;
  onCopyLink: (row: StashRow) => void;
  onArchive: (row: StashRow) => void;
  onRemove: (row: StashRow) => void;
  /** On the phone: what has a column of its own in the table. */
  phone?: { favorite: boolean; onStar: (row: StashRow) => void };
}

/** What can be done with one row. */
export function RowMenu({ row, onCopyLink, onArchive, onRemove, phone }: Props) {
  const { belongs } = row;
  return (
    <Menu
      label="More"
      side="right"
      button={(props) => (
        <button {...props} className="t-ib tb-more" tabIndex={-1} data-cell="more">
          <Icon name="dots" />
        </button>
      )}
    >
      {phone && (
        <>
          <MenuItem onSelect={() => phone.onStar(row)}>
            {phone.favorite ? 'Remove from favorites' : 'Add to favorites'}
          </MenuItem>
          {belongs && (
            <MenuItem to={to.stash(belongs.id)} hint={belongs.why}>
              {belongs.sign}
            </MenuItem>
          )}
          <MenuLine />
        </>
      )}
      <MenuItem onSelect={() => onCopyLink(row)}>Copy link</MenuItem>
      <MenuItem onSelect={() => onArchive(row)}>{row.archived ? 'Unarchive' : 'Archive'}</MenuItem>
      <SureItem onSure={() => onRemove(row)}>Delete</SureItem>
    </Menu>
  );
}
