import { buildAgentOnboardingPrompt } from '../../components/api/api-data';
import type { NewlyCreatedToken, TokenListItem, TokenScope } from '../../types';
import { endingSoon } from '../app/useCare';
import { day, daysLeft } from '../shared/when';
import { some } from '../shared/count';

const DAY = 86_400_000;
/** The longest term the server takes (`CreateTokenSchema`). */
const MAX_DAYS = 3650;

export const nameOf = (token: { label: string }) => token.label || 'Unnamed';

export interface End {
  state: 'ended' | 'soon' | 'later' | 'none';
  text: string;
  days: number;
}

/** When a token ends, in words; `soon` when it is one of those the top bar speaks of. */
export function endOf(token: TokenListItem, now: number, soon: boolean): End {
  const { expiresAt } = token;
  if (expiresAt === null) return { state: 'none', text: 'No end', days: Infinity };
  const days = daysLeft(expiresAt, now);
  // As the server has it: over from that moment on, and so is a date nobody can read.
  if (!(Date.parse(expiresAt) > now)) {
    return { state: 'ended', text: `Ended ${day(expiresAt, now)}`, days };
  }
  if (!soon) return { state: 'later', text: `until ${day(expiresAt, now)}`, days };
  return { state: 'soon', text: days === 0 ? 'Ends today' : `${some(days, 'day')} left`, days };
}

const ORDER = ['soon', 'ended', 'later', 'none'];

/** What needs a look first; the others as the server has them, newest first. */
export function sorted(tokens: readonly TokenListItem[], now: number) {
  const soon = new Set(endingSoon(tokens, now).map(({ token }) => token.id));
  const rank = (end: End) => ORDER.indexOf(end.state === 'none' ? 'later' : end.state);
  return tokens
    .map((token) => ({ token, end: endOf(token, now, soon.has(token.id)) }))
    .sort((a, b) => {
      const by = rank(a.end) - rank(b.end);
      return by || (a.end.state === 'soon' ? a.end.days - b.end.days : 0);
    });
}

/** Days from creation to end, so a renewed token lasts as long as the old one. */
export function termOf({ createdAt, expiresAt }: TokenListItem): number | null {
  if (expiresAt === null) return null;
  const days = Math.round((Date.parse(expiresAt) - Date.parse(createdAt)) / DAY);
  return Number.isFinite(days) ? Math.min(MAX_DAYS, Math.max(1, days)) : null;
}

/** The onboarding prompt with this token in it and the scopes it really has. */
export function promptFor({ token, scopes }: NewlyCreatedToken): string {
  return buildAgentOnboardingPrompt(location.origin, token).replace(
    /\(scopes: [^)]*\)/,
    () => `(scopes: ${scopes.join(', ')})`,
  );
}

export const SCOPES: { value: TokenScope; tip: string }[] = [
  { value: 'read', tip: 'Read and search stashes' },
  { value: 'write', tip: 'Read, create, change and delete stashes' },
  { value: 'admin', tip: 'Everything, also tokens, backup and import' },
  { value: 'mcp', tip: 'Connect to the MCP server; its tools need read or write too' },
];
