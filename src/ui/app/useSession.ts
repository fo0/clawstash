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

/** Who is signed in. `undefined` until the server has answered once. */
export function useSession() {
  const [session, setSession] = useState<AdminSessionInfo>();
  const turn = useRef(0);

  /** `sure`: a server that does not answer counts as signed out (first load only). */
  const check = useCallback(async (sure: boolean) => {
    const mine = ++turn.current;
    try {
      const answer = await api.adminCheckSession();
      if (mine === turn.current) setSession(answer);
    } catch {
      if (mine === turn.current && sure) setSession(NOBODY);
    }
  }, []);

  useEffect(() => {
    setAuthToken(readToken());
    void check(true);
    // An ended session answers 401, or 403 as long as its token is sent.
    onLoadError((error) => {
      if (error instanceof ApiHttpError && [401, 403].includes(error.status)) void check(false);
    });
    return () => onLoadError(null);
  }, [check]);

  const signIn = useCallback(
    async (password: string) => {
      const { token } = await api.adminLogin(password);
      keepToken(token);
      await check(true);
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

  return { session, signIn, signOut };
}
