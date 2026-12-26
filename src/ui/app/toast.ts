/**
 * Short notices at the bottom, from anywhere, also across a change of screen:
 *
 *     say('Saved v8');                         gone after 3 s
 *     say('Archived', { undo: restore });      8 s, with an Undo button
 *     fail('Backup failed: no access');        stays until it is closed
 *
 * One notice and one error at a time. Success is a notice only when nothing on
 * the screen shows it already.
 */
export interface Notice {
  id: number;
  text: string;
  undo?: () => void;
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
export function fail(what: unknown): void {
  const text = what instanceof Error ? what.message : String(what);
  set({ error: { id: ++ids, text } });
}

/** Closes one notice; a newer one stays. */
export function dismiss(id: number): void {
  if (notices.notice?.id === id) set({ notice: null });
  if (notices.error?.id === id) set({ error: null });
}
