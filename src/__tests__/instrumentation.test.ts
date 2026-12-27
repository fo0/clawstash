import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { register } from '../instrumentation';
import { closeDb, getDb } from '../server/singleton';

vi.mock('../server/backup/backup-scheduler', () => ({
  initBackupScheduler: () => {
    throw new Error('No scheduler');
  },
}));

describe('register', () => {
  let errors: MockInstance<typeof console.error>;
  const logged = () =>
    errors.mock.calls.map(([line]) => String(line)).filter((line) => !line.startsWith('[DB]'));

  beforeEach(() => {
    vi.stubEnv('DATABASE_PATH', ':memory:');
    vi.stubEnv('ADMIN_PASSWORD', 'secret');
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    closeDb();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('starts one builder, whatever became of the backups and however often it runs', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    const setBuilder = vi.spyOn(getDb().knowledge, 'setBuilder');
    await register();
    await register();
    expect(setBuilder).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual(Array(2).fill('[backup] scheduler init failed:'));
  });

  it('does nothing in another runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    await register();
    expect(errors).not.toHaveBeenCalled();
  });

  it('lets the server start without a database', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    // Below a file there is no room for a database, on no system.
    vi.stubEnv('DATABASE_PATH', `${fileURLToPath(import.meta.url)}/none.db`);
    await expect(register()).resolves.toBeUndefined();
    expect(logged()).toContain('[knowledge] builder init failed:');
  });
});
