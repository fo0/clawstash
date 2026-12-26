import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiHttpError, NO_ANSWER, setAuthToken } from '../../api';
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
/** What this tab sends, and whether the browser keeps it for the others, too. */
let used = '';
let kept = true;
function send(token: string): void {
  used = token;
  setAuthToken(token);
}
/** Without storage the session lives in this tab only. */
function keepToken(token: string): void {
  send(token);
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    kept = true;
  } catch {
    kept = false;
  }
}
/** Another tab may have signed in again, or out. */
function takeToken(): void {
  if (kept) send(readToken());
}

const isRefusal = (error: unknown): boolean =>
  // An ended session answers 401, or 403 as long as its token is sent.
  error instanceof ApiHttpError && [401, 403].includes(error.status);

let recheck: (() => Promise<AdminSessionInfo | null>) | null = null;
/**
 * What a refused write means. `new`: another tab signed in again, it is worth a
 * second try. `over`: nobody is signed in, the login stands there now. `same`:
 * it is none of that, the error is one to show.
 */
export async function sessionAfter(error: unknown): Promise<'new' | 'over' | 'same'> {
  if (!recheck || !isRefusal(error)) return 'same';
  const before = used;
  const session = await recheck();
  if (session?.authRequired && !session.authenticated) return 'over';
  return session && used !== before ? 'new' : 'same';
}

/** The first question, asked while the code of the GUI is still on its way (`ahead.ts`). */
let early: Promise<AdminSessionInfo> | null = null;
export function beginSession(): void {
  takeToken();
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

  /** Null when there was no answer. */
  const ask = useCallback(async (): Promise<AdminSessionInfo | null> => {
    const mine = ++turn.current;
    takeToken();
    const asking = early ?? api.adminCheckSession();
    early = null;
    try {
      const answer = await asking;
      if (mine === turn.current) {
        setSession(answer);
        setLost(false);
      }
      return answer;
    } catch {
      if (mine === turn.current) setLost(true);
      return null;
    }
  }, []);
  /** False when there was no answer. */
  const check = useCallback(async () => (await ask()) !== null, [ask]);

  useEffect(() => {
    void ask();
    recheck = ask;
    onLoadError((error) => void (isRefusal(error) && ask()));
    // Another tab signed out or in: this one goes along and shows nothing more.
    const onStorage = ({ key }: StorageEvent) => {
      if (key !== null && key !== TOKEN_KEY) return;
      void ask().then((now) => {
        if (now?.authRequired && !now.authenticated) forgetAll();
      });
    };
    window.addEventListener('storage', onStorage);
    return () => {
      recheck = null;
      onLoadError(null);
      window.removeEventListener('storage', onStorage);
    };
  }, [ask]);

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
      if (!(await check())) throw new Error(NO_ANSWER);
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
