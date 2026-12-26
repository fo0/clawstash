import { api } from '../../api';
import { fail, over, say } from '../app/toast';
import { refresh } from '../app/useLoad';
import { cell, reason } from './cell';
import { elsewhere } from './useBackup';

/** Waiting for the reader to type the code at GitHub. */
export interface Pending {
  code: string;
  uri: string;
}

/** Signing in or a token: what one could not do the other makes good. */
export const CONNECT = 'connect';

/** GitHub's documented minimum. */
const MIN_SECONDS = 5;
/** The code stays valid at GitHub: a short hiccup must not cost the reader a new one. */
const MAX_FAILURES = 3;

/**
 * Signing in with a code at github.com. It goes on while the reader looks at
 * something else, also outside of the settings, until it is done, over or
 * cancelled.
 */
export const pending = cell<Pending | null>(null);
export const cancelSignIn = () => pending.set(null);

const wait = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

export async function signIn(clientId: string): Promise<void> {
  let mine: Pending;
  let session: string;
  let seconds: number;
  try {
    const start = await api.startBackupDeviceFlow(clientId.trim() || undefined);
    mine = { code: start.userCode, uri: start.verificationUri };
    session = start.sessionId;
    seconds = Math.max(start.interval, MIN_SECONDS);
  } catch (error) {
    fail(`Sign-in not started. ${reason(error)}`, CONNECT);
    return;
  }
  pending.set(mine);
  // The server has kept the client ID.
  refresh('backup');
  void waitFor(mine, session, seconds);
}

async function waitFor(mine: Pending, session: string, seconds: number): Promise<void> {
  const off = () => pending.get() !== mine;
  for (let failures = 0; ;) {
    await wait(seconds);
    if (off()) return;
    try {
      const { status, login, error } = await api.pollBackupDeviceFlow(session);
      if (off()) return;
      failures = 0;
      if (status === 'pending') continue;
      if (status === 'error') fail(`Not signed in. ${error || 'GitHub gave no reason'}`, CONNECT);
      else {
        over(CONNECT);
        if (elsewhere()) say(`Backup connected as ${login ?? 'GitHub user'}`);
      }
    } catch (error) {
      if (off()) return;
      if (++failures < MAX_FAILURES) continue;
      fail(`Not signed in. ${reason(error)}`, CONNECT);
    }
    pending.set(null);
    refresh('backup');
    return;
  }
}
