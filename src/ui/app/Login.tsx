import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Logo } from './Logo';

/** The rate limiter answers "HTTP 429"; that helps nobody. */
const reason = (error: unknown) => {
  const text = error instanceof Error ? error.message : 'Login failed';
  return /\b429\b|too many/i.test(text)
    ? 'Too many attempts — please wait a moment and try again.'
    : text;
};

export function Login({ onSignIn }: { onSignIn: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  // Only a key event tells, so it cannot be known before the first letter.
  const [caps, setCaps] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const watchCaps = (event: KeyboardEvent) => setCaps(event.getModifierState?.('CapsLock'));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSignIn(password);
    } catch (thrown) {
      setError(reason(thrown));
      field.current?.focus();
      field.current?.select();
    } finally {
      setBusy(false);
    }
  };

  const notes = [error && 'login-error', caps && 'login-caps'].filter(Boolean).join(' ');
  return (
    <main className="ap-login">
      <h1 className="t-hide">Sign in to ClawStash</h1>
      <form className="ap-login-form" onSubmit={submit}>
        <span className="t-brand">
          <Logo />
          ClawStash
        </span>
        <div className="ap-login-field">
          <input
            ref={field}
            id="login-password"
            name="password"
            type={shown ? 'text' : 'password'}
            autoComplete="current-password"
            className="t-in"
            aria-label="Password"
            placeholder="Password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            // Not `disabled`: the focus would be lost after a wrong password.
            readOnly={busy}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the only control of its own page
            autoFocus
            onKeyDown={watchCaps}
            onKeyUp={watchCaps}
            onBlur={() => setCaps(false)}
            aria-invalid={error ? true : undefined}
            aria-describedby={notes || undefined}
          />
          <button
            type="button"
            className="ap-login-show"
            aria-label={shown ? 'Hide password' : 'Show password'}
            onClick={() => setShown(!shown)}
          >
            {shown ? 'Hide' : 'Show'}
          </button>
        </div>
        <button type="submit" className="t-btn main" disabled={busy || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div className="ap-login-note">
          <p id="login-error" role="alert">
            {error}
          </p>
          <p id="login-caps" role="status">
            {caps && 'Caps Lock is on'}
          </p>
        </div>
      </form>
    </main>
  );
}
