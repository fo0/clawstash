import type Database from 'better-sqlite3';
import crypto from 'crypto';
import { bindingKeyFor } from './session-store';

/** `app_settings` key: random secret of this installation that signs device marks. */
const SECRET_KEY = 'login_device_secret';

/** How long a browser counts as known after its last login. */
export const LOGIN_DEVICE_DAYS = 90;

const MARK = /^([0-9a-f]{32})\.(\d{13,15})\.([0-9a-f]{64})$/;

/**
 * Recognises a browser that has logged in before, by a signed mark it keeps as
 * a cookie (Backlog #165).
 *
 * The mark is worth one thing: login attempts from that browser are counted in
 * a bucket of their own instead of the ceiling all clients share. It is no
 * session, opens no route and does not replace the password.
 *
 * It is only handed out after a correct login, and it ends with the password
 * it was issued under (`bindingKeyFor`), so nobody who lost access
 * keeps extra attempts. The secret goes into the signed text to keep a mark on
 * its own from saying anything about the password; whoever holds a mark and a
 * copy of the database pays a full scrypt per guess, as with a session.
 */
export class LoginDeviceStore {
  constructor(private readonly db: Database.Database) {}

  /** The mark for a browser that just logged in; `id` when it already has one. */
  issue(password: string, id = crypto.randomBytes(16).toString('hex')): string {
    // Kept if there is one already: another process may share the database.
    this.db
      .prepare('INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)')
      .run(SECRET_KEY, crypto.randomBytes(32).toString('hex'), new Date().toISOString());
    const expires = Date.now() + LOGIN_DEVICE_DAYS * 24 * 60 * 60 * 1000;
    return `${id}.${expires}.${this.sign(id, String(expires), password)}`;
  }

  /** The ID in a mark this installation issued under `password`, or `undefined`. */
  identify(mark: string | undefined, password: string): string | undefined {
    const [, id, expires, signature] = MARK.exec(mark ?? '') ?? [];
    if (!id || Number(expires) < Date.now()) return undefined;
    const expected = this.sign(id, expires, password);
    if (!expected) return undefined;
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ? id : undefined;
  }

  /** Empty as long as nobody has logged in: there is no secret to sign with yet. */
  private sign(id: string, expires: string, password: string): string {
    const row = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SECRET_KEY) as
      { value: string } | undefined;
    if (!row) return '';
    // Session bindings use the same key over a raw token, which starts with
    // `csa_`; `device:` keeps the two apart.
    return crypto
      .createHmac('sha256', bindingKeyFor(password))
      .update(`device:${row.value}:${id}:${expires}`)
      .digest('hex');
  }
}
