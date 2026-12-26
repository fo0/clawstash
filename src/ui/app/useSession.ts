import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiHttpError, setAuthToken } from '../../api';
import type { AdminSessionInfo } from '../../types';
import { forgetAll, onLoadError } from './useLoad';

const TOKEN_KEY = 'clawstash_admin_token';
const NOBODY: AdminSessionInfo = { authenticated: false, authRequired: true };

function readToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}
/** Without storage the session lives in this tab only. */
function keepToken(token: string): void {
  setAuthToken(token);
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // See above.
  }
}

/** The first question, asked while the code of the GUI is still on its way (`ahead.ts`). */
let early: Promise<AdminSessionInfo> | null = null;
export function beginSession(): void {
  setAuthToken(readToken());
  early = api.adminCheckSession();
  early.catch(() => {});
}

/**
 * Who is signed in. `session` is undefined until the server has answered once;
 * `lost`: it does not, so nobody can know whether a password is needed.
 */
export function useSession() {
  const [session, setSession] = useState<AdminSessionInfo>();
  const [lost, setLost] = useState(false);
  const turn = useRef(0);

  /** False when there was no answer. */
  const check = useCallback(async (): Promise<boolean> => {
    const mine = ++turn.current;
    const asking = early ?? api.adminCheckSession();
    early = null;
    try {
      const answer = await asking;
      if (mine === turn.current) {
        setSession(answer);
        setLost(false);
      }
      return true;
    } catch {
      if (mine === turn.current) setLost(true);
      return false;
    }
  }, []);

  useEffect(() => {
    setAuthToken(readToken());
    void check();
    // An ended session answers 401, or 403 as long as its token is sent.
    onLoadError((error) => {
      if (error instanceof ApiHttpError && [401, 403].includes(error.status)) void check();
    });
    return () => onLoadError(null);
  }, [check]);

  const unknown = lost && !session;
  useEffect(() => {
    if (!unknown) return;
    const again = () => void check();
    window.addEventListener('focus', again);
    window.addEventListener('online', again);
    return () => {
      window.removeEventListener('focus', again);
      window.removeEventListener('online', again);
    };
  }, [unknown, check]);

  const signIn = useCallback(
    async (password: string) => {
      const { token } = await api.adminLogin(password);
      keepToken(token);
      if (!(await check())) throw new Error('The server does not answer');
    },
    [check],
  );
  const signOut = useCallback(async () => {
    try {
      await api.adminLogout();
    } catch {
      // The token is dropped here in any case.
    }
    turn.current++;
    keepToken('');
    forgetAll();
    setSession(NOBODY);
  }, []);

  return { session, lost: unknown, check, signIn, signOut };
}
