/**
 * Next.js instrumentation hook — runs when the server boots (dev, `next start`,
 * and standalone output alike), never during `next build`. Used to start what
 * works without a request: the GitHub backup scheduler (refs #108), and the
 * builder of index, ties and map (refs #860).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (!process.env.ADMIN_PASSWORD) {
    console.warn(
      '[security] ADMIN_PASSWORD is not set: ClawStash is running in OPEN MODE. All REST/MCP routes (including admin data export, token CRUD, and GitHub-backup config) are reachable without authentication. Set ADMIN_PASSWORD to require login.',
    );
  }
  try {
    // Dynamic import: keeps better-sqlite3 (native addon) out of the
    // edge/client bundles that also evaluate this module's exports.
    const { initBackupScheduler } = await import('./server/backup/backup-scheduler');
    initBackupScheduler();
  } catch (err) {
    // Backup must never prevent the app from booting.
    console.error('[backup] scheduler init failed:', err);
  }
  try {
    const { getDb } = await import('./server/singleton');
    const { startBuilder } = await import('./server/knowledge/builder');
    startBuilder(getDb());
  } catch (err) {
    // Without it the app works from what is built already.
    console.error('[knowledge] builder init failed:', err);
  }
}
