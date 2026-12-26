/**
 * Undo for the text of one file. The browser's own history ends with the field
 * it belongs to, and the field goes with its tab; this one lives as long as the
 * editor. Only the changed stretch is kept, so a long text costs little.
 */
export interface Caret {
  start: number;
  end: number;
}
interface Step {
  at: number;
  out: string;
  put: string;
  before: Caret;
  after: Caret;
  time: number;
  /** Letters, not a paste: more of them may join. */
  typed: boolean;
}
export interface History {
  steps: Step[];
  /** How many of them are in the text now. */
  done: number;
}

const MAX_STEPS = 500;
const PAUSE_MS = 1500;

export const newHistory = (): History => ({ steps: [], done: 0 });

function stepOf(old: string, now: string): Pick<Step, 'at' | 'out' | 'put'> {
  const most = Math.min(old.length, now.length);
  let at = 0;
  while (at < most && old.charCodeAt(at) === now.charCodeAt(at)) at++;
  let tail = 0;
  while (
    tail < most - at &&
    old.charCodeAt(old.length - 1 - tail) === now.charCodeAt(now.length - 1 - tail)
  ) {
    tail++;
  }
  return { at, out: old.slice(at, old.length - tail), put: now.slice(at, now.length - tail) };
}

/** Notes an edit. Letters typed one after the other are one step, up to the end of a word. */
export function record(
  history: History,
  old: string,
  now: string,
  before: Caret,
  after: Caret,
  time = Date.now(),
): void {
  if (old === now) return;
  const change = stepOf(old, now);
  const typed = change.put.length === 1 && !/[\r\n]/.test(change.put);
  const step = { ...change, before, after, time, typed };
  history.steps.length = history.done;
  const last = history.steps.at(-1);
  const goesOn =
    last &&
    last.typed &&
    typed &&
    step.out === '' &&
    last.at + last.put.length === step.at &&
    time - last.time < PAUSE_MS &&
    !(/\s$/.test(last.put) && /\S/.test(step.put));
  if (goesOn) {
    Object.assign(last, { put: last.put + step.put, after, time });
    return;
  }
  history.steps.push(step);
  if (history.steps.length > MAX_STEPS) history.steps.shift();
  history.done = history.steps.length;
}

const swap = (text: string, at: number, out: string, put: string) =>
  text.slice(0, at) + put + text.slice(at + out.length);

export interface Edit extends Caret {
  text: string;
}

export function undo(history: History, text: string): Edit | null {
  const step = history.steps[history.done - 1];
  if (!step) return null;
  history.done--;
  return { text: swap(text, step.at, step.put, step.out), ...step.before };
}

export function redo(history: History, text: string): Edit | null {
  const step = history.steps[history.done];
  if (!step) return null;
  history.done++;
  return { text: swap(text, step.at, step.out, step.put), ...step.after };
}
