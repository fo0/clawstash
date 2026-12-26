/**
 * App-wide UI timing constants (milliseconds).
 *
 * Centralised so the same intent (debounce, toast, confirm) is tuned once
 * across all consumers. Module-scoped per-component constants stay where
 * they are (e.g. mermaid animation, mermaid zoom-persist debounce, session
 * cleanup interval, version cache TTL).
 */

/** Auto-dismiss for "copied" / "copy failed" toast feedback. */
export const COPY_TOAST_DURATION_MS = 2000;
