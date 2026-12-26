import type { ClawStashDB } from '../db';

export interface Builder {
  /** Something may need building. Called after every write, so it must be cheap. */
  kick(): void;
  stop(): void;
}

/**
 * Builds index, ties and map in small slices between requests and registers
 * itself with `db.knowledge.setBuilder`.
 *
 * Not built yet: does nothing.
 */
export function startBuilder(_db: ClawStashDB): Builder {
  return { kick: () => {}, stop: () => {} };
}

/** Everything the builder would do, at once. For tests. */
export function runBuilderToEnd(_db: ClawStashDB): void {}
