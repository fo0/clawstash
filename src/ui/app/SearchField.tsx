import { useState, type KeyboardEvent, type RefObject } from 'react';
import { api } from '../../api';
import { some } from '../shared/count';
import { Icon } from '../shared/icons';
import { sendFieldKey } from './fieldKeys';
import { back, getHere, go, notedElement, searchFor } from './nav';
import { to } from './route';
import { enterField, SEARCH_FIELD } from './Screen';
import { useLoad } from './useLoad';
import { useHere } from './useRoute';

interface Props {
  field: RefObject<HTMLInputElement | null>;
  /** Phone: the row with the field closes. */
  onLeave: () => void;
}

/**
 * One field for all screens. It keeps its own text and stays mounted while the
 * screens change under it, so no letter and no caret is lost. The address
 * follows the text, and the text follows the address after Back or a click.
 */
export function SearchField({ field, onLeave }: Props) {
  const { route, visit } = useHere();
  const asked = route.screen === 'search' ? route.q : '';
  const [text, setText] = useState(asked);
  const [seen, setSeen] = useState({ asked, visit });
  if (seen.asked !== asked || seen.visit !== visit) {
    setSeen({ asked, visit });
    // Spaces only is no search; they stay in the field.
    if (asked !== text && (asked || text.trim())) setText(asked);
  }
  const total = useLoad('count', async () => (await api.listStashes({ limit: 1 })).total).data;
  const words = total === undefined ? 'stashes' : some(total, 'stash', 'stashes');

  const leave = () => {
    const from = notedElement();
    setText('');
    onLeave();
    field.current?.blur();
    // On the way back `Screen` returns the focus, else it is done here.
    if (getHere().route.screen === 'search') back();
    else from?.focus({ preventScroll: true });
  };
  /** Shows what was searched and read lately. */
  const openEmpty = () => {
    if (!text && route.screen !== 'search') go(to.search());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      leave();
    } else if (!sendFieldKey(event.nativeEvent) && /^(Enter|ArrowDown)$/.test(event.key)) {
      openEmpty();
    }
  };

  return (
    <label className="ap-find" htmlFor={SEARCH_FIELD}>
      <Icon name="search" />
      <input
        ref={field}
        id={SEARCH_FIELD}
        type="text"
        role="searchbox"
        aria-label="Search"
        placeholder={`Search ${words}`}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="search"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          searchFor(event.target.value);
        }}
        onFocus={enterField}
        onClick={openEmpty}
        onKeyDown={onKeyDown}
      />
      {text || route.screen === 'search' ? (
        <button
          type="button"
          className="ap-esc"
          aria-label="Clear search"
          title="Clear search"
          onClick={(event) => {
            // The label would hand the click to the field.
            event.preventDefault();
            leave();
          }}
        >
          Esc
        </button>
      ) : (
        <kbd className="t-kbd" aria-hidden="true">
          /
        </kbd>
      )}
    </label>
  );
}
