import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClawStashDB } from '../../db';
import { LOGIN_DEVICE_DAYS } from '../login-device-store';

describe('LoginDeviceStore', () => {
  const DAY = 24 * 60 * 60 * 1000;

  afterEach(() => {
    vi.useRealTimers();
  });

  it('knows a browser again until the mark ends', () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 0, 1));
    const { loginDevices } = new ClawStashDB(':memory:');
    const mark = loginDevices.issue('pw');
    const id = loginDevices.identify(mark, 'pw');
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(loginDevices.identify(loginDevices.issue('pw', id), 'pw')).toBe(id);

    vi.setSystemTime(Date.UTC(2026, 0, 1) + LOGIN_DEVICE_DAYS * DAY + 1);
    expect(loginDevices.identify(mark, 'pw')).toBeUndefined();
  });

  it('takes no mark of another installation, not even with the same password', () => {
    const [one, other] = [new ClawStashDB(':memory:'), new ClawStashDB(':memory:')];
    const mark = one.loginDevices.issue('pw');
    expect(other.loginDevices.identify(mark, 'pw')).toBeUndefined();
    other.loginDevices.issue('pw');
    expect(other.loginDevices.identify(mark, 'pw')).toBeUndefined();
  });

  it('is no session', () => {
    const db = new ClawStashDB(':memory:');
    expect(db.validateAdminSession(db.loginDevices.issue('pw'), 'pw').valid).toBe(false);
  });
});
