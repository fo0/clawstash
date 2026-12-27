import type { ComponentProps } from 'react';
import { isModifiedClick } from '../../utils/link-click';
import { Link } from '../app/Link';
import { useMapView, type MapView } from './view';

type Props = ComponentProps<typeof Link>;

/** From the map to a stash. On the one of a search that is a hit: Back leads to the search. */
export function StashLink(props: Props) {
  const { onOpen } = useMapView();
  if (!onOpen) return <Link {...props} />;
  return <Link {...props} hit onClick={(event) => isModifiedClick(event) || onOpen()} />;
}

/** To what the map only counts; from the one of a search to another view of the same search. */
export function RestLink({ of, ...props }: Omit<Props, 'to'> & { of: keyof MapView['rest'] }) {
  const { rest, onOpen } = useMapView();
  const { route, title } = rest[of];
  return <Link title={title} {...props} to={route} instead={!!onOpen} />;
}
