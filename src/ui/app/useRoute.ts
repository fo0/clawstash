import { useSyncExternalStore } from 'react';
import { getHere, subscribe, type Here } from './nav';

/**
 * Moving around. Plain functions, usable in any handler:
 *
 *     go(to.stash(id))                    a new screen, Back returns here
 *     go(to.stash(id), { hit: true })     out of the search, Back returns to the hit
 *     go(to.stash(id), { instead: true }) takes the place of this one (after saving)
 *     replace({ ...route, only: 'fav' })  filter, tab, sort: no entry, no jump
 *     back()                              what the Back arrow and Esc do
 *
 * A click on something with a name is a `Link` (`Link.tsx`), never `go`.
 */
export { back, go, replace, type GoOptions, type Here } from './nav';
export { to, type Route } from './route';

/** For the shell and for parts outside a screen; a screen gets `route` as a prop. */
export const useHere = (): Here => useSyncExternalStore(subscribe, getHere, getHere);
