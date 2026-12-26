import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Icon } from '../shared/icons';
import { modalOpen } from './layers';
import { Link } from './Link';
import { Logo } from './Logo';
import { back } from './nav';
import { PlusMenu } from './PlusMenu';
import { to } from './route';
import { SearchField } from './SearchField';
import { useCare } from './useCare';
import { useKeys } from './useKeys';
import { useHere } from './useRoute';

/** The same on every screen: nothing in it moves when the screen changes. */
export function TopBar() {
  const { route, visit } = useHere();
  const care = useCare();
  const field = useRef<HTMLInputElement>(null);
  const searching = route.screen === 'search';

  // Phone: the field has a row of its own, opened by the button. It belongs to
  // the visit, so it closes with the next screen.
  const [askedAt, setAskedAt] = useState(-1);
  const asking = searching || askedAt === visit;

  const find = () => {
    // The row must stand before the field can take the focus, and a phone shows
    // its keyboard only for a focus within the tap itself.
    flushSync(() => setAskedAt(visit));
    field.current?.focus();
    field.current?.select();
  };
  useKeys({ '/': find });
  const latest = useRef(find);
  useLayoutEffect(() => {
    latest.current = find;
  });
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { ctrlKey, metaKey, altKey, shiftKey, key, code } = event;
      // `code` with Alt: on a Mac Alt+K types another letter.
      const isK = altKey ? code === 'KeyK' : key.toLowerCase() === 'k';
      if (!isK || shiftKey || (ctrlKey || metaKey) === altKey) return;
      event.preventDefault();
      if (!modalOpen()) latest.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const inSettings = route.screen === 'settings';
  const reasons = [care.backup, care.token?.tip, care.update].filter(Boolean).join('\n');
  const dot = care.backup ? 'ap-dot' : reasons ? 'ap-dot ap-dot-narrow' : '';
  return (
    <header className={asking ? 'ap-top ap-asking' : 'ap-top'}>
      <Link to={to.start()} className="t-brand" title="All stashes" aria-label="ClawStash">
        <Logo />
        <span className="ap-word">ClawStash</span>
      </Link>
      <nav className="ap-nav" aria-label="Main">
        <Link
          to={to.start()}
          className={inSettings ? 'ap-nav-a' : 'ap-nav-a on'}
          aria-current={route.screen === 'start' ? 'page' : inSettings ? undefined : 'true'}
        >
          Stashes
        </Link>
        <Link
          to={to.settings()}
          className={`ap-nav-a ap-nav-set ${dot} ${inSettings ? 'on' : ''}`}
          aria-current={inSettings ? (route.area ? 'true' : 'page') : undefined}
          title={reasons || undefined}
        >
          Settings
        </Link>
      </nav>
      <SearchField field={field} onLeave={() => setAskedAt(-1)} />
      <div className="ap-right">
        <button
          type="button"
          className="t-ib ap-find-open"
          aria-label="Search"
          title="Search"
          aria-expanded={asking}
          onClick={() => {
            if (!asking) return find();
            setAskedAt(-1);
            if (searching) back();
          }}
        >
          <Icon name="search" />
        </button>
        {care.token && (
          <Link to={to.settings('tokens')} className="ap-care" title={care.token.tip}>
            {care.token.text}
          </Link>
        )}
        {care.update && (
          <Link to={to.settings('about')} className="ap-care" title={care.update}>
            Update
          </Link>
        )}
        <PlusMenu />
      </div>
    </header>
  );
}
