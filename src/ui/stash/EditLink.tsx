import type { MouseEvent } from 'react';
import { isModifiedClick } from '../../utils/link-click';
import { Link } from '../app/Link';
import { getHere, noteFocus } from '../app/nav';
import type { EditRoute } from '../app/route';
import { go, to } from '../app/useRoute';
import { Icon } from '../shared/icons';
import { placeOf } from './place';

/** The line the address names is marked in the text; as long as it is in view it is the one meant. */
function namedInView(): boolean {
  const box = document.querySelector('.sp-sheet .in-focus')?.getBoundingClientRect();
  if (!box) return false;
  return box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
}

/** The editor, opened at the file and the line one reads. */
export function editRoute(id: string): EditRoute {
  const { route } = getHere();
  if (route.screen !== 'stash' || route.id !== id) return to.edit(id);
  const place = (route.line > 0 && namedInView() ? null : placeOf(route)) ?? route;
  return to.edit(id, { file: place.file, line: place.line });
}

/** Pages turn and texts scroll without a new drawing, so a click works out the address anew. */
export function EditLink({ id, title }: { id: string; title?: string }) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isModifiedClick(event)) return;
    event.preventDefault();
    noteFocus(event.currentTarget);
    go(editRoute(id));
  };
  return (
    <Link className="t-btn" to={editRoute(id)} title={title} data-key="edit" onClick={onClick}>
      <Icon name="pen" /> Edit
    </Link>
  );
}
