import { isNotFoundError } from '../../api';

export interface Outcome {
  done: string[];
  failed: string[];
  /** Those of `failed` that somebody else deleted. */
  gone: string[];
  /** What the first failure said. */
  reason: string;
  /** What was thrown, for `fail`: the notice goes when all of it has worked after all. */
  errors: unknown[];
}

/** The server does one thing at a time; a few under way only hide the way there. */
const AT_ONCE = 4;

/** Runs one request per stash and goes on when one of them fails. */
export async function each<T extends { id: string }>(
  items: readonly T[],
  run: (item: T) => Promise<unknown>,
  onStep?: (done: number) => void,
): Promise<Outcome> {
  const outcome: Outcome = { done: [], failed: [], gone: [], reason: '', errors: [] };
  const waiting = [...items];
  const work = async () => {
    for (let item = waiting.shift(); item; item = waiting.shift()) {
      try {
        await run(item);
        outcome.done.push(item.id);
      } catch (error) {
        outcome.failed.push(item.id);
        outcome.errors.push(error);
        if (isNotFoundError(error)) outcome.gone.push(item.id);
        outcome.reason ||= error instanceof Error ? error.message : String(error);
      }
      onStep?.(outcome.done.length + outcome.failed.length);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return outcome;
}
