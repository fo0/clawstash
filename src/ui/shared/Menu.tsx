import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useLayer } from '../app/layers';
import { Link } from '../app/Link';
import type { Route } from '../app/route';
import { MenuContext, useMenu } from './menu-context';

/**
 * A menu under its button: arrows, Home, End, Esc, a click outside, focus back
 * to the button. It lies above everything and never sticks out of the window.
 *
 *     <Menu label="More" button={(p) => <button {...p} className="t-ib"><Icon name="dots" /></button>}>
 *       <MenuItem onSelect={copyId} hint="8 chars">Copy ID</MenuItem>
 *       <MenuItem to={to.fresh({ from: id })}>Duplicate</MenuItem>
 *       <MenuLine />
 *       <MenuItem on={wrap} onSelect={flip} stays>Wrap</MenuItem>
 *       <SureItem onSure={remove}>Delete</SureItem>       (Sure.tsx)
 *
 * `label` names the menu and, unless the button says otherwise, the button.
 * Free content (a search field, a list) may stand between the items.
 */
export interface MenuButtonProps {
  type: 'button';
  ref: (element: HTMLButtonElement | null) => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
  'aria-label'?: string;
  title?: string;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
}
interface MenuProps {
  label: string;
  button: (props: MenuButtonProps) => ReactNode;
  children: ReactNode;
  /** The edge of the button the menu keeps to. */
  side?: 'left' | 'right';
  /** The button shows its own words: no tooltip, no other name. */
  worded?: boolean;
  className?: string;
}

const GAP = 6;
const EDGE = 8;
const ITEMS =
  '[role^="menuitem"]:not([aria-disabled="true"], :disabled), input:not([type="file"], :disabled)';

/**
 * Within a part that is zoomed the pixels of a style are not those of the
 * window, and browsers do not agree in which of the two they measure. So it is
 * measured: the menu itself over the whole window, then 100 pixels less.
 */
function scaleOf(menu: HTMLElement): { pixel: number; window: number } {
  const { style } = menu;
  const width = () => menu.getBoundingClientRect().width;
  style.cssText = 'inset:0;width:auto;height:auto;max-width:none;max-height:none';
  const whole = width();
  style.left = '100px';
  const pixel = (whole - width()) / 100 || 1;
  style.cssText = '';
  return { pixel, window: whole / document.documentElement.clientWidth || 1 };
}

/** Below the button, above it when there is more room, always inside the window. */
function place(menu: HTMLElement, button: HTMLElement, side: 'left' | 'right'): void {
  const { scrollTop } = menu;
  const { pixel, window: unit } = scaleOf(menu);
  const [windowWidth, windowHeight] = [innerWidth * unit, innerHeight * unit];
  const at = button.getBoundingClientRect();
  if (menu.getBoundingClientRect().width > windowWidth - 2 * EDGE) {
    menu.style.maxWidth = `${(windowWidth - 2 * EDGE) / pixel}px`;
  }
  const { width, height } = menu.getBoundingClientRect();
  const below = windowHeight - at.bottom - GAP - EDGE;
  const above = at.top - GAP - EDGE;
  const up = height > below && above > below;
  menu.style.maxHeight = `${Math.max(120, up ? above : below) / pixel}px`;
  const top = up ? at.top - GAP - Math.min(height, above) : at.bottom + GAP;
  const left = side === 'right' ? at.right - width : at.left;
  menu.style.top = `${Math.max(EDGE, top) / pixel}px`;
  menu.style.left = `${Math.max(EDGE, Math.min(left, windowWidth - width - EDGE)) / pixel}px`;
  // Measured without its height it has nothing to scroll.
  menu.scrollTop = scrollTop;
}

export function Menu({ label, button, children, side, worded, className }: MenuProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const buttonEl = useRef<HTMLButtonElement | null>(null);
  const menuEl = useRef<HTMLDivElement>(null);

  const close = useCallback((focus = true) => {
    // Before the menu goes: afterwards the browser has put the focus on <body>.
    if (focus && menuEl.current?.contains(document.activeElement)) buttonEl.current?.focus();
    setOpen(false);
  }, []);
  useLayer(open, close, { modal: true });

  useLayoutEffect(() => {
    const menu = menuEl.current;
    if (!open || !menu || !buttonEl.current) return;
    // The top layer: no box cuts it off or lies above. A test DOM has none, and
    // would hide an element that asks for it.
    if ('showPopover' in menu) {
      menu.popover = 'manual';
      menu.showPopover();
    }
    place(menu, buttonEl.current, side ?? 'left');
    menu.querySelector<HTMLElement>(ITEMS)?.focus({ preventScroll: true });
  }, [open, side]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const at = event.target as Node;
      if (menuEl.current?.contains(at) || buttonEl.current?.contains(at)) return;
      setOpen(false);
    };
    // The page moved under it, or the keyboard of a phone came up.
    const again = (event: Event) => {
      // Its own list may scroll. A resize comes from the window, which is no node.
      if (event.target instanceof Node && menuEl.current?.contains(event.target)) return;
      if (menuEl.current && buttonEl.current) {
        place(menuEl.current, buttonEl.current, side ?? 'left');
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    window.addEventListener('resize', again);
    document.addEventListener('scroll', again, { capture: true, passive: true });
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('resize', again);
      document.removeEventListener('scroll', again, true);
    };
  }, [open, side]);

  const move = (event: KeyboardEvent) => {
    if (event.key === 'Tab') return close();
    const items = [...(menuEl.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
    const now = items.indexOf(document.activeElement as HTMLElement);
    const inText = document.activeElement instanceof HTMLInputElement;
    const next: Record<string, number> = {
      ArrowDown: (now + 1) % items.length,
      ArrowUp: (now <= 0 ? items.length : now) - 1,
      ...(!inText && { Home: 0, End: items.length - 1 }),
    };
    const to = next[event.key];
    if (to === undefined) return;
    event.preventDefault();
    items[to]?.focus();
  };

  return (
    <>
      {button({
        type: 'button',
        ref: (element) => void (buttonEl.current = element),
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        ...(!worded && { 'aria-label': label, title: label }),
        onClick: () => (open ? close() : setOpen(true)),
        onKeyDown: (event) => {
          if (open || event.key !== 'ArrowDown') return;
          event.preventDefault();
          setOpen(true);
        },
      })}
      {open && (
        <div
          ref={menuEl}
          id={id}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          className={`t-menu t-scroll ${className ?? ''}`}
          onKeyDown={move}
        >
          <MenuContext value={close}>{children}</MenuContext>
        </div>
      )}
    </>
  );
}

interface ItemProps {
  children: ReactNode;
  /** Another screen: the item is a real link. */
  to?: Route;
  /** A plain address: a download, an outside page. */
  href?: string;
  onSelect?: () => void;
  /** Small and quiet on the right: a count, a size, a key. */
  hint?: ReactNode;
  /** One of several and whether it is the chosen one; with `stays` a switch. */
  on?: boolean;
  /** The menu stays open after a click. */
  stays?: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
}

export function MenuItem(props: ItemProps) {
  const { children, to, href, onSelect, hint, on, stays, disabled, title, className } = props;
  const close = useMenu();
  const shared = {
    role: on === undefined ? 'menuitem' : stays ? 'menuitemcheckbox' : 'menuitemradio',
    'aria-checked': on,
    tabIndex: -1,
    title,
    className: `t-mi ${on ? 'on' : ''} ${className ?? ''}`,
    onClick: () => {
      if (!stays) close();
      onSelect?.();
    },
  } as const;
  const inside = (
    <>
      <span className="t-cut" dir="auto">
        {children}
      </span>
      {hint !== undefined && <small>{hint}</small>}
    </>
  );
  if (to) {
    // The way back leads to the button of the menu, not to an item that is gone.
    return (
      <Link {...shared} to={to} data-key={undefined}>
        {inside}
      </Link>
    );
  }
  if (href) {
    return (
      <a {...shared} href={href}>
        {inside}
      </a>
    );
  }
  return (
    <button {...shared} type="button" disabled={disabled}>
      {inside}
    </button>
  );
}

export const MenuLine = () => <hr />;
