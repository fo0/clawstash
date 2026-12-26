import { api } from '../../api';
import type { TokenListItem } from '../../types';
import { day, daysLeft, useMinute } from '../shared/when';
import { useApp } from './store';
import { useLoad } from './useLoad';

/** From here on the bar speaks of a token that ends. */
const SOON_DAYS = 14;

export interface Care {
  token: { text: string; tip: string } | null;
  update: string;
  backup: string;
}

const sameUse = (a: TokenListItem, b: TokenListItem) =>
  a.label === b.label && [...a.scopes].sort().join() === [...b.scopes].sort().join();
const endAt = ({ expiresAt }: TokenListItem) =>
  expiresAt === null ? Infinity : Date.parse(expiresAt);

/**
 * The tokens that end soon and still need somebody, the first one first: not
 * one that has been renewed, which is a newer token with the same label and
 * scopes that ends later. Settings marks the same ones.
 */
export function endingSoon(tokens: readonly TokenListItem[], now: number) {
  return tokens
    .flatMap((token) => {
      const { expiresAt } = token;
      const left = expiresAt ? daysLeft(expiresAt, now) : -1;
      if (!expiresAt || left < 0 || left > SOON_DAYS) return [];
      const renewed = tokens.some(
        (it) =>
          Date.parse(it.createdAt) > Date.parse(token.createdAt) &&
          endAt(it) > endAt(token) &&
          sameUse(it, token),
      );
      return renewed ? [] : [{ token, expiresAt, left }];
    })
    .sort((a, b) => a.left - b.left);
}

/** The token that ends first, if that is soon. Ended ones stand in Settings only. */
export function tokenCare(tokens: readonly TokenListItem[], now: number): Care['token'] {
  const [next] = endingSoon(tokens, now);
  if (!next) return null;
  const { expiresAt, left } = next;
  const { label } = next.token;
  return {
    text: left === 0 ? 'Token ends today' : `Token ends in ${left} day${left === 1 ? '' : 's'}`,
    tip: `Token ${label} ends on ${day(expiresAt, now)}`,
  };
}

/**
 * What needs a look, for the top bar. The Settings screen uses the same keys
 * (`tokens`, `backup`, `version`), so a change there is seen here at once.
 */
export function useCare(): Care {
  const { admin } = useApp();
  const now = useMinute();
  const tokens = useLoad(admin ? 'tokens' : null, () => api.listTokens());
  const backup = useLoad(admin ? 'backup' : null, () => api.getBackupSettings());
  const version = useLoad('version', () => api.getBuildVersion());
  const { latest, update_available: old } = version.data ?? {};
  const from = latest?.commit_date ? ` of ${day(latest.commit_date, now)}` : '';
  return {
    token: tokenCare(tokens.data?.tokens ?? [], now),
    update: old ? `The version${from} is available` : '',
    backup: backup.data?.unhealthy ? 'Backup is failing' : '',
  };
}
