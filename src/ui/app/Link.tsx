import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { isModifiedClick } from '../../utils/link-click';
import { go, noteFocus, type GoOptions } from './nav';
import { format, type Route } from './route';

interface Props extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>, GoOptions {
  to: Route;
  /** Name of this place for the way back; the address unless two links share it. */
  'data-key'?: string;
}

/**
 * Every way to another screen: a real link, so a middle click, Ctrl and "copy
 * link" work. The way back returns the focus to it.
 *
 *     <Link to={to.stash(id)} className="tb-name">caddy</Link>
 *     <Link to={to.stash(id)} hit>…</Link>     in the search
 */
export function Link({ to, hit, instead, onClick, children, ...rest }: Props) {
  const href = format(to);
  const click = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || isModifiedClick(event)) return;
    event.preventDefault();
    noteFocus(event.currentTarget);
    go(to, { hit, instead });
  };
  return (
    <a data-key={href} {...rest} href={href} onClick={click}>
      {children}
    </a>
  );
}
