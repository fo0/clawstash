import { isAttachmentFile } from './attachment';
import type { FileEncoding } from '../types';

/**
 * Per-browser "auto-collapse long files" preference for the stash viewer:
 * files with more lines than the threshold start collapsed when a stash is
 * opened. `0` turns it off.
 */

export const AUTO_COLLAPSE_PREF_KEY = 'clawstash-auto-collapse-lines';
export const DEFAULT_AUTO_COLLAPSE_LINES = 250;
/** Upper bound a stored value is clamped to — a typo must not mean "never". */
export const MAX_AUTO_COLLAPSE_LINES = 100_000;

/** Values the settings stepper moves through (0 = off). */
export const AUTO_COLLAPSE_STEPS = [
  0, 50, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000,
] as const;

function normalize(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.floor(value), MAX_AUTO_COLLAPSE_LINES);
}

/** The stored threshold, or the default when nothing (valid) is stored. */
export function getAutoCollapseLines(): number {
  try {
    const stored = localStorage.getItem(AUTO_COLLAPSE_PREF_KEY);
    if (stored === null || stored.trim() === '') return DEFAULT_AUTO_COLLAPSE_LINES;
    return normalize(Number(stored)) ?? DEFAULT_AUTO_COLLAPSE_LINES;
  } catch {
    return DEFAULT_AUTO_COLLAPSE_LINES;
  }
}

export function setAutoCollapseLines(value: number): void {
  const normalized = normalize(value);
  if (normalized === null) return;
  try {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, String(normalized));
  } catch {
    /* ignore — storage disabled */
  }
}

/** The next stepper value above (`dir` 1) or below (`dir` -1) `value`. */
export function stepAutoCollapseLines(value: number, dir: 1 | -1): number {
  if (dir === 1) {
    return AUTO_COLLAPSE_STEPS.find((s) => s > value) ?? value;
  }
  for (let i = AUTO_COLLAPSE_STEPS.length - 1; i >= 0; i--) {
    if (AUTO_COLLAPSE_STEPS[i] < value) return AUTO_COLLAPSE_STEPS[i];
  }
  return value;
}

/**
 * Whether `content` has more than `limit` lines. Counts newlines with
 * `indexOf` and stops as soon as the limit is passed, so a huge file costs
 * no more than its first `limit` lines. A trailing newline does not start a
 * new line.
 */
export function exceedsLineCount(content: string, limit: number): boolean {
  let lines = content.length === 0 ? 0 : 1;
  let pos = content.indexOf('\n');
  while (pos !== -1) {
    if (pos < content.length - 1) lines++;
    if (lines > limit) return true;
    pos = content.indexOf('\n', pos + 1);
  }
  return lines > limit;
}

/**
 * Ids of the files that start collapsed under `threshold` (0 = none).
 * Attachments are skipped: they show a compact card instead of their content.
 */
export function autoCollapsedFileIds(
  files: readonly {
    id: string;
    filename: string;
    content: string;
    attachment?: boolean;
    encoding?: FileEncoding;
  }[],
  threshold: number,
): Set<string> {
  const ids = new Set<string>();
  if (threshold <= 0) return ids;
  for (const f of files) {
    if (isAttachmentFile(f)) continue;
    if (exceedsLineCount(f.content, threshold)) ids.add(f.id);
  }
  return ids;
}
