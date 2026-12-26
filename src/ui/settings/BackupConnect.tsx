import { useState, type FormEvent } from 'react';
import { api } from '../../api';
import type { BackupSettingsResponse } from '../../types';
import { fail, over } from '../app/toast';
import { put, refresh } from '../app/useLoad';
import { Sure } from '../shared/Sure';
import { reason } from './cell';
import { copy } from '../shared/copy';
import { cancelSignIn, CONNECT, pending, signIn, type Pending } from './signIn';

/**
 * Forms of GitHub, filled in. What GitHub does not know in the address it
 * ignores, so at worst they open empty.
 */
const NEW_APP = `https://github.com/settings/applications/new?${new URLSearchParams({
  'oauth_application[name]': 'ClawStash Backup',
  'oauth_application[url]': 'https://github.com/fo0/clawstash',
  // The form wants one; signing in with a code never calls it.
  'oauth_application[callback_url]': 'http://localhost',
})}`;
const NEW_TOKEN = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
  name: 'ClawStash Backup',
  description: 'Mirrors ClawStash stashes into the backup repository.',
  contents: 'write',
})}`;
/** Mirrors of the server's limits. */
const MIN_CLIENT_ID = 10;
const MIN_TOKEN = 8;

const take = (response: BackupSettingsResponse) => {
  put('backup', response);
  refresh('backup/');
};

function Code({ code, uri }: Pending) {
  return (
    <section className="se-fresh" aria-label="Sign in with GitHub">
      <p>
        <b>Type this code at GitHub</b> <span role="status">Waiting for GitHub</span>
      </p>
      <code className="se-device">{code}</code>
      <div className="t-acts">
        <button type="button" className="t-btn" onClick={() => copy(code, 'code')}>
          Copy
        </button>
        {uri.startsWith('https://') ? (
          <a className="t-btn main" href={uri} target="_blank" rel="noopener noreferrer">
            Open GitHub
          </a>
        ) : (
          <span>{uri}</span>
        )}
        <button type="button" className="t-btn t-end" onClick={cancelSignIn}>
          Cancel
        </button>
      </div>
    </section>
  );
}

/** One field with its button, and where to get what goes into it. */
function Way(props: {
  label: string;
  button: string;
  link: { href: string; text: string; tip: string };
  first?: string;
  secret?: boolean;
  min: number;
  onUse: (value: string) => Promise<void>;
}) {
  const { label, button, link, first = '', secret, min, onUse } = props;
  const [value, setValue] = useState(first);
  const [busy, setBusy] = useState(false);
  const clean = value.trim();
  const can = clean.length >= min && !/\s/.test(clean) && !busy;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!can) return;
    setBusy(true);
    await onUse(clean);
    setBusy(false);
  };
  return (
    <form className="se-form" onSubmit={(event) => void submit(event)}>
      <div className="se-row">
        <span>{label}</span>
        <span className="se-with">
          <input
            className="t-in"
            aria-label={label === 'Or a token' ? 'Token' : label}
            type={secret ? 'password' : 'text'}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <button type="submit" className="t-btn" disabled={!can}>
            {button}
          </button>
        </span>
      </div>
      <p className="se-hint">
        <a
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          title="Opens GitHub, filled in"
        >
          {link.text}
        </a>{' '}
        {link.tip}
      </p>
    </form>
  );
}

/** The account at GitHub: sign in with a code or with a token, and the way out. */
export function BackupConnect({ response }: { response: BackupSettingsResponse }) {
  const waiting = pending.use();
  const { connection, tokenSet, settings } = response;

  const disconnect = async () => {
    try {
      take(await api.disconnectBackup());
    } catch (error) {
      fail(`Not disconnected. ${reason(error)}`, error);
    }
  };
  const connect = async (token: string) => {
    try {
      take(await api.connectBackupPat(token));
      over(CONNECT);
    } catch (error) {
      fail(`Not connected. ${reason(error)}`, CONNECT);
    }
  };
  if (waiting) return <Code {...waiting} />;
  return (
    <section className="se-stack" aria-label="Connection">
      <h2>Connection</h2>
      {tokenSet ? (
        <div className="se-form">
          <div className="se-row">
            <span>Account</span>
            <span className="se-with">
              <b title={connection?.method === 'oauth' ? 'Signed in with GitHub' : 'With a token'}>
                {connection?.login ?? 'GitHub'}
              </b>
              <Sure
                title="Removes the access to GitHub from this server. The repository stays as it is."
                asking="Sure?"
                onSure={() => void disconnect()}
              >
                Disconnect
              </Sure>
            </span>
          </div>
        </div>
      ) : (
        <>
          <Way
            label="Client ID"
            button="Sign in"
            first={settings.oauthClientId}
            min={MIN_CLIENT_ID}
            link={{ href: NEW_APP, text: 'Create an app', tip: 'and tick Enable Device Flow' }}
            onUse={signIn}
          />
          <Way
            label="Or a token"
            button="Connect"
            secret
            min={MIN_TOKEN}
            link={{ href: NEW_TOKEN, text: 'Create a token', tip: 'for the one repository' }}
            onUse={connect}
          />
        </>
      )}
    </section>
  );
}
