import { useEffect, useRef } from 'react';
import { Sure } from '../shared/Sure';
import { copy } from '../shared/copy';
import { nameOf, promptFor } from './tokenWords';
import { useTokenDesk, type Fresh } from './TokenDesk';

/** The value of a token that was just made. The server cannot show it a second time. */
export function FreshToken({ fresh: { token, old } }: { fresh: Fresh }) {
  const { seen, done, revoke } = useTokenDesk();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
    seen();
  }, [token.id, seen]);
  const words = [`Copy ${nameOf(token)} now`, 'It is shown only once'];
  return (
    <section className="se-fresh" aria-label={words.join('. ')}>
      <p>
        <b>{words[0]}</b>
        <span>{words[1]}</span>
      </p>
      <code>{token.token}</code>
      <div className="t-acts">
        <button
          ref={first}
          type="button"
          className="t-btn main"
          onClick={() => copy(token.token, 'token')}
        >
          Copy
        </button>
        <button
          type="button"
          className="t-btn"
          title="For the agent: this token, the addresses and the first steps"
          onClick={() => copy(promptFor(token), 'prompt')}
        >
          Copy prompt for agent
        </button>
        {old && (
          <Sure
            className="t-btn se-revoke-old"
            title={`Agents that still use ${old.tokenPrefix}… lose access at once`}
            asking="Click again"
            onSure={() => void revoke(old)}
          >
            Revoke the old one
          </Sure>
        )}
        <button
          type="button"
          className="t-btn t-end"
          title="Takes the value off the screen"
          onClick={done}
        >
          Done
        </button>
      </div>
    </section>
  );
}
