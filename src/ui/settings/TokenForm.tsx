import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { TokenScope } from '../../types';
import { Icon } from '../shared/icons';
import { Seg } from '../shared/Seg';
import { SCOPES } from './tokenWords';
import { useTokenDesk } from './TokenDesk';

/** Mirror of the server's cap (`CreateTokenSchema.label`). */
const MAX_LABEL = 200;
const TERMS = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
  { value: '', label: 'No end' },
];

/** A new token: label, scopes, term. The value comes in `FreshToken`. */
export function TokenForm() {
  const { create, stop, busy } = useTokenDesk();
  const [label, setLabel] = useState('');
  const [scopes, setScopes] = useState<TokenScope[]>(['read', 'mcp']);
  const [term, setTerm] = useState('90');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  const can = !!label.trim() && scopes.length > 0 && !busy;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (can) void create(label.trim(), scopes, term ? Number(term) : null);
  };
  const toggle = (scope: TokenScope) => {
    const on = (it: TokenScope) => (it === scope ? !scopes.includes(it) : scopes.includes(it));
    setScopes(SCOPES.map(({ value }) => value).filter(on));
  };
  return (
    <form className="se-form se-box" aria-label="New token" onSubmit={submit}>
      <h2>New token</h2>
      <label>
        <span>Label</span>
        <input
          ref={field}
          className="t-in"
          placeholder="Agent and machine"
          maxLength={MAX_LABEL}
          autoComplete="off"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
      </label>
      <div className="se-row">
        <span>Scopes</span>
        <div className="se-of" role="group" aria-label="Scopes">
          {SCOPES.map(({ value, tip }) => (
            <button
              key={value}
              type="button"
              role="checkbox"
              aria-checked={scopes.includes(value)}
              className="t-toggle"
              title={tip}
              onClick={() => toggle(value)}
            >
              <span className={scopes.includes(value) ? 't-check on' : 't-check'}>
                <Icon name="check" size={11} />
              </span>
              {value}
            </button>
          ))}
        </div>
      </div>
      <div className="se-row">
        <span>Ends after</span>
        <Seg label="Ends after" value={term} options={TERMS} onChange={setTerm} />
      </div>
      <div className="t-foot">
        <button type="button" className="t-btn" onClick={stop}>
          Cancel
        </button>
        <button type="submit" className="t-btn main" disabled={!can}>
          Create
        </button>
      </div>
    </form>
  );
}
