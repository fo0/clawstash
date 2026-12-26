import { useEffect, useRef } from 'react';
import { api } from '../../api';
import type { TokenListItem } from '../../types';
import { Link } from '../app/Link';
import { to } from '../app/route';
import { useApp } from '../app/store';
import { useLoad } from '../app/useLoad';
import { Icon } from '../shared/icons';
import { Sure } from '../shared/Sure';
import { full, useMinute } from '../shared/when';
import { FreshToken } from './FreshToken';
import { count, some } from '../shared/count';
import { Missing, Tile } from './Tile';
import { useTokenDesk } from './TokenDesk';
import { TokenForm } from './TokenForm';
import { nameOf, sorted, type End } from './tokenWords';

/** The same key as in the top bar, so both change together. */
function useTokens() {
  const { admin } = useApp();
  const now = useMinute();
  const loaded = useLoad(admin ? 'tokens' : null, () => api.listTokens());
  const tokens = loaded.data?.tokens;
  return { loaded, admin, list: tokens && sorted(tokens, now) };
}

const RENEW =
  'New token with the same label, scopes and term. The value of the old one cannot be shown again.';

export function TokensLine() {
  const { admin, list } = useTokens();
  if (!admin) return 'Admin only';
  if (!list) return null;
  const [first] = list;
  if (first?.end.state === 'soon') {
    const { days } = first.end;
    return `${nameOf(first.token)} ends ${days === 0 ? 'today' : `in ${some(days, 'day')}`}`;
  }
  const ended = list.filter(({ end }) => end.state === 'ended').length;
  return some(list.length, 'token') + (ended ? `, ${count(ended)} ended` : '');
}

function Ending({ token, end }: { token: TokenListItem; end: End }) {
  const { renew, busy } = useTokenDesk();
  return (
    <div className="se-ending">
      <p className="se-fig">
        <b>{end.days || 'Today'}</b>{' '}
        <span>
          {end.days ? `${end.days === 1 ? 'day' : 'days'} left for ` : 'ends '}
          {nameOf(token)}
        </span>
      </p>
      <button
        type="button"
        className="t-btn main"
        data-key="renew"
        title={RENEW}
        disabled={busy}
        onClick={() => void renew(token)}
      >
        Renew
      </button>
    </div>
  );
}

export function TokensTile() {
  const { loaded, admin, list } = useTokens();
  const { begin, fresh } = useTokenDesk();
  if (!admin) {
    return (
      <Tile area="tokens" locked>
        <p className="se-say">Admin only</p>
      </Tile>
    );
  }
  const soon = list?.[0]?.end.state === 'soon' ? list[0] : undefined;
  const others = list?.slice(soon ? 1 : 0) ?? [];
  // One line is kept for "2 more".
  const room = soon ? 4 : 6;
  const shown = others.length > room ? others.slice(0, room - 1) : others;
  return (
    <Tile area="tokens" note={list && String(list.length)}>
      <Missing of={loaded} />
      {soon && <Ending token={soon.token} end={soon.end} />}
      {list?.length === 0 && <p className="se-say">None yet</p>}
      {others.length > 0 && (
        <ul className="se-lines">
          {shown.map(({ token, end }) => (
            <li key={token.id} className={end.state === 'ended' ? 'se-line hot' : 'se-line'}>
              <b title={nameOf(token)}>{nameOf(token)}</b>
              <span className="se-s">{token.scopes.join(', ')}</span>
              <span className="se-r" title={token.expiresAt ? full(token.expiresAt) : undefined}>
                {end.text}
              </span>
            </li>
          ))}
          {others.length > shown.length && (
            <li className="se-line">
              <Link to={to.settings('tokens')} data-key="more-tokens" className="se-more">
                {count(others.length - shown.length)} more
              </Link>
            </li>
          )}
        </ul>
      )}
      <div className="se-acts se-foot">
        {fresh && (
          <Link to={to.settings('tokens')} data-key="fresh-token" className="t-btn main">
            Copy {nameOf(fresh.token)}
          </Link>
        )}
        <button type="button" className="t-btn" data-key="new-token" onClick={begin}>
          New token
        </button>
      </div>
    </Tile>
  );
}

function Row({ token, end, isNew }: { token: TokenListItem; end: End; isNew: boolean }) {
  const { renew, revoke, busy } = useTokenDesk();
  const { label, tokenPrefix, scopes, createdAt, expiresAt } = token;
  const name = nameOf({ label });
  const dates = `Created ${full(createdAt)}${expiresAt ? `\nEnds ${full(expiresAt)}` : ''}`;
  return (
    <li className={end.state === 'soon' || end.state === 'ended' ? 'se-token hot' : 'se-token'}>
      <div className="se-who">
        <b title={name}>{name}</b>
        {isNew && <span className="se-note">new</span>}
        <span className="t-mono">{tokenPrefix}…</span>
      </div>
      <span className="se-scopes">{scopes.join(', ')}</span>
      <span className="se-until" title={dates}>
        {end.text}
      </span>
      <div className="t-acts">
        <button
          type="button"
          className={end.state === 'soon' ? 't-btn main' : 't-btn'}
          aria-label={`Renew ${name} ${tokenPrefix}`}
          title={RENEW}
          disabled={busy}
          onClick={() => void renew(token)}
        >
          Renew
        </button>
        <Sure
          className="t-btn se-revoke"
          title={
            end.state === 'ended'
              ? `Removes ${name} from the list`
              : `Agents that use ${name} lose access at once`
          }
          asking="Sure?"
          aria-label={`Revoke ${name} ${tokenPrefix}`}
          onSure={() => void revoke(token)}
        >
          Revoke
        </Sure>
      </div>
    </li>
  );
}

export function TokensPage() {
  const { loaded, admin, list } = useTokens();
  const { making, begin, fresh } = useTokenDesk();
  const box = useRef<HTMLDivElement>(null);

  // What had the focus is gone (a revoked row, the closed form, the put away
  // value): it goes on at the button that is always there. Where nothing in
  // here had it, as on the first load of the page, nothing moves.
  const shape = `${making} ${fresh?.token.id} ${fresh?.old?.id} ${list?.length}`;
  const last = useRef<Element | null>(null);
  useEffect(() => {
    if (!last.current || last.current.isConnected) return;
    last.current = null;
    if (document.activeElement !== document.body) return;
    box.current?.querySelector<HTMLElement>('.se-add')?.focus();
  }, [shape]);

  if (!admin) return <p className="se-none">Tokens need the admin scope</p>;
  return (
    <div ref={box} className="se-stack" onFocus={(event) => (last.current = event.target)}>
      {fresh && <FreshToken fresh={fresh} />}
      <Missing of={loaded} />
      {!!list?.length && (
        <ul className="se-tokens">
          {list.map(({ token, end }) => (
            <Row key={token.id} token={token} end={end} isNew={token.id === fresh?.token.id} />
          ))}
        </ul>
      )}
      {making ? (
        <TokenForm />
      ) : (
        list && (
          <button type="button" className="t-btn se-add" onClick={begin}>
            <Icon name="plus" />
            New token
          </button>
        )
      )}
    </div>
  );
}
