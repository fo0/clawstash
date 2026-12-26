import { onAnswered, redone } from '../../api';

/**
 * Short notices at the bottom, from anywhere, also across a change of screen:
 *
 *     say('Saved v8');                         gone after 3 s
 *     say('Archived', { undo: restore });      8 s, with an Undo button
 *     fail('Backup failed: no access');        stays until it is closed
 *
 * One notice and one error at a time. Success is a notice only when nothing on
 * the screen shows it already.
 *
 * An error goes when what it speaks of works after all. For a request that is
 * seen here, as long as the notice has its error:
 *
 *     fail(`Not exported. ${reason(error)}`, error);
 *
 * An error of several has a list of them. Anything else has a name for it:
 *
 *      fail('Not copied', 'copy');  …  over('copy');
 *
 * A name may be a part of another: `over('backup')` also ends `backup/1a`, not
 * the other way round.
 */
export interface Notice {
  id: number;
  text: string;
  undo?: () => void;
  /** Of an error: what has to work for it to go. */
  of?: unknown[];
}
export interface Notices {
  notice: Notice | null;
  error: Notice | null;
}

let ids = 0;
let notices: Notices = { notice: null, error: null };
const listeners = new Set<() => void>();

function set(next: Partial<Notices>): void {
  notices = { ...notices, ...next };
  listeners.forEach((listener) => listener());
}

export const getNotices = () => notices;
export const subscribeNotices = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function say(text: string, { undo }: { undo?: () => void } = {}): void {
  set({ notice: { id: ++ids, text, undo } });
}

/** `what` is a sentence, or what was thrown. */
export function fail(what: unknown, of: unknown = what): void {
  const text = what instanceof Error ? what.message : String(what);
  set({ error: { id: ++ids, text, of: [of].flat() } });
}

/** What failed under this name has worked. */
export function over(name: string): void {
  const ended = (it: unknown) => it === name || String(it).startsWith(`${name}/`);
  if (notices.error?.of?.some(ended)) set({ error: null });
}
onAnswered((asked) => {
  const { error } = notices;
  const of = error?.of?.filter((it) => !redone(it, asked));
  if (of?.length !== error?.of?.length) set({ error: of?.length ? { ...error!, of } : null });
});

/** Closes one notice; a newer one stays. */
export function dismiss(id: number): void {
  if (notices.notice?.id === id) set({ notice: null });
  if (notices.error?.id === id) set({ error: null });
}
