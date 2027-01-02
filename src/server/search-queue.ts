/**
 * Searches one after the other. SQLite works synchronously in the one server
 * process, so a search holds up everything else for as long as it takes. In the
 * queue others are served between two of them, its length is bounded, and a
 * search nobody waits for any more is left out.
 *
 * The database owns the queue (`db.searches`): it is the one object all routes
 * of a build share, while each has its own copy of this module.
 */

/**
 * Searches that may wait, whoever asks. Measured with 500 stashes: two people who
 * type without a pause and five agents with four searches at once have up to 51
 * waiting. At 50 to 250 ms for a page of hits the last one waits about ten seconds.
 */
export const MAX_WAITING_SEARCHES = 64;

/**
 * Rounds of the event loop before each search. That a caller has hung up during
 * the one before is known only after several: with one or two rounds most of
 * those searches were still done, with ten nearly none. An idle round takes
 * microseconds.
 */
export const ROUNDS_BETWEEN = 10;

/** A search that was not done. The message is written for the caller. */
export class SearchRefusedError extends Error {
  constructor() {
    super('The server is busy with other searches. Try again in a few seconds.');
    this.name = 'SearchRefusedError';
  }
}

/** By name, not `instanceof`, for the reason given at `isAmbiguousStashIdError`. */
export function isSearchRefusedError(err: unknown): err is SearchRefusedError {
  return err instanceof Error && err.name === 'SearchRefusedError';
}

export class SearchQueue {
  /** What starts each search that waits, the next one first. */
  private readonly waiting: (() => void)[] = [];
  private isWorking = false;
  private readonly shared = new Map<string, { answer: Promise<unknown>; callers: Callers }>();

  /**
   * Does `search` when its turn comes. Throws `SearchRefusedError` when too many
   * wait already, and when `caller` aborts before the turn: that search is never
   * begun, and its place is free at once.
   */
  async inTurn<T>(search: () => T | Promise<T>, caller?: AbortSignal): Promise<T> {
    if (caller?.aborted || this.waiting.length >= MAX_WAITING_SEARCHES) {
      throw new SearchRefusedError();
    }
    await this.turn(caller);
    try {
      return await search();
    } finally {
      void this.startNext();
    }
  }

  /**
   * `inTurn` once for all who ask under the same `key` until the answer is there.
   * Left out only when all of them are gone.
   */
  inSharedTurn<T>(key: string, search: () => Promise<T>, caller?: AbortSignal): Promise<T> {
    const known = this.shared.get(key);
    if (known) {
      known.callers.add(caller);
      return known.answer as Promise<T>;
    }
    const callers = new Callers(caller);
    const answer = this.inTurn(search, callers.gone).finally(() => this.shared.delete(key));
    this.shared.set(key, { answer, callers });
    return answer;
  }

  private turn(caller?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const start = () => {
        caller?.removeEventListener('abort', leave);
        resolve();
      };
      const leave = () => {
        this.waiting.splice(this.waiting.indexOf(start), 1);
        reject(new SearchRefusedError());
      };
      caller?.addEventListener('abort', leave, { once: true });
      this.waiting.push(start);
      if (!this.isWorking) void this.startNext();
    });
  }

  private async startNext(): Promise<void> {
    this.isWorking = true;
    // Also before the first one: requests that came together are all counted then.
    for (let i = 0; i < ROUNDS_BETWEEN; i++) await new Promise(setImmediate);
    const start = this.waiting.shift();
    this.isWorking = start !== undefined;
    start?.();
  }
}

/** Those who wait for one answer; `gone` aborts once all of them have. */
class Callers {
  private waiting = 0;
  private readonly controller = new AbortController();
  readonly gone = this.controller.signal;

  constructor(first?: AbortSignal) {
    this.add(first);
  }

  /** One without a signal stays to the end. */
  add(caller?: AbortSignal): void {
    this.waiting++;
    const leave = () => {
      if (--this.waiting === 0) this.controller.abort();
    };
    if (caller?.aborted) leave();
    else caller?.addEventListener('abort', leave, { once: true });
  }
}
