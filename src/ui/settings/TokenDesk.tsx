import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { api } from '../../api';
import type { NewlyCreatedToken, TokenListItem, TokenScope } from '../../types';
import { go } from '../app/nav';
import { to } from '../app/route';
import { fail, say } from '../app/toast';
import { refresh } from '../app/useLoad';
import { cell, reason } from './cell';
import { nameOf, termOf } from './tokenWords';

/**
 * What the tile and the page of the tokens share: the open form, and the value
 * of a new token. The server shows that value once, so it stays until the
 * reader has seen it and puts it away or leaves the settings. One that came
 * after they left waits here, in memory only, until they are back.
 */
export interface Fresh {
  token: NewlyCreatedToken;
  /** The token it was made to take the place of. */
  old?: TokenListItem;
  /** The value has been on the screen. */
  shown: boolean;
}
const held = cell<Fresh | null>(null);
const seen = () => {
  const fresh = held.get();
  if (fresh && !fresh.shown) held.set({ ...fresh, shown: true });
};

interface Desk {
  making: boolean;
  fresh: Fresh | null;
  /** A token is being created. */
  busy: boolean;
  begin: () => void;
  stop: () => void;
  create: (label: string, scopes: TokenScope[], days: number | null) => Promise<void>;
  /** A new token with label, scopes and term of this one, which stays until it is revoked. */
  renew: (token: TokenListItem) => Promise<void>;
  revoke: (token: TokenListItem) => Promise<void>;
  /** The value of the new token is on the screen. */
  seen: () => void;
  /** Takes it off the screen. */
  done: () => void;
}

const Context = createContext<Desk | null>(null);

export function useTokenDesk(): Desk {
  const desk = useContext(Context);
  if (!desk) throw new Error('useTokenDesk outside of the settings');
  return desk;
}

export function TokenDesk({ children }: { children: ReactNode }) {
  const [making, setMaking] = useState(false);
  const fresh = held.use();
  const [busy, setBusy] = useState(false);
  // Two clicks can come before the first one is drawn.
  const running = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      // Not at once: in development React takes an effect back and runs it again.
      queueMicrotask(() => {
        if (!here.current && held.get()?.shown) held.set(null);
      });
    };
  }, []);

  const add = useCallback(
    async (label: string, scopes: TokenScope[], days: number | null, old?: TokenListItem) => {
      if (running.current) return;
      // Another one must not take the place of a value nobody has seen.
      if (held.get()?.shown === false) return go(to.settings('tokens'));
      running.current = true;
      setBusy(true);
      try {
        const token = await api.createToken(label, scopes, days);
        held.set({ token, old, shown: false });
        setMaking(false);
        // Whoever left the settings meanwhile is not pulled back.
        if (here.current) go(to.settings('tokens'));
        else say(`Created ${nameOf(token)}, copy it in Settings`);
      } catch (error) {
        fail(`Token not created. ${reason(error)}`, error);
      } finally {
        running.current = false;
        setBusy(false);
        // Also after an error: a session that ended is noticed by a load.
        refresh('tokens');
      }
    },
    [],
  );

  const desk = useMemo<Desk>(
    () => ({
      making,
      fresh,
      busy,
      begin: () => {
        setMaking(true);
        go(to.settings('tokens'));
      },
      stop: () => setMaking(false),
      create: (label, scopes, days) => add(label, scopes, days),
      renew: (token) => add(token.label, token.scopes, termOf(token), token),
      revoke: async ({ id, label }) => {
        try {
          await api.deleteToken(id);
          const fresh = held.get();
          if (fresh?.token.id === id) held.set(null);
          else if (fresh?.old?.id === id) held.set({ ...fresh, old: undefined });
        } catch (error) {
          fail(`${nameOf({ label })} not revoked. ${reason(error)}`, error);
        } finally {
          refresh('tokens');
        }
      },
      seen,
      done: () => held.set(null),
    }),
    [making, fresh, busy, add],
  );
  return <Context value={desk}>{children}</Context>;
}
