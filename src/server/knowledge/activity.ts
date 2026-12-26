import type { Activity } from '../../knowledge-types';
import type { Knowledge } from './index';
import { isAgentReadSql, isReadSql } from './reads';

const MAX_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CLIENTS = 20;
const MAX_TOP = 10;
const MAX_NAME = 60;

type Client = Activity['clients'][number];

/** Callers of which only the way they came is known. */
const VIA_NAMES: Record<Client['via'], string> = { mcp: 'MCP', api: 'REST', ui: 'Web' };

/**
 * Reads and writes from `access_log`, by day (UTC, also days without any), by
 * caller and by stash. `days` counts today; at most 90. The log keeps a fixed
 * number of rows, so on a busy store the first days may lie before its start.
 *
 * Looking at versions is neither a read nor a write, as in every other count.
 * `top` counts reads by agents only, as `StashExtras.reads` does.
 */
export function readActivity({ db, names }: Knowledge, days: number): Activity {
  const count = Math.min(MAX_DAYS, Math.max(1, Math.trunc(days) || 1));
  const today = Date.parse(dayOf(Date.now()));
  const all = Array.from({ length: count }, (_, i) => dayOf(today - (count - 1 - i) * DAY_MS));
  // A bare day sorts before every time on it, in both formats the log has.
  const [since] = all;
  const sums = `COALESCE(SUM(${isReadSql('l')}), 0) AS reads,
    COALESCE(SUM(l.action NOT LIKE 'read%'), 0) AS writes`;

  const byDay = db
    .prepare(
      `SELECT substr(l.timestamp, 1, 10) AS day, ${sums} FROM access_log l
       WHERE l.timestamp >= ? GROUP BY 1`,
    )
    .all(since) as Activity['days'];
  const found = new Map(byDay.map((row) => [row.day, row]));

  const callers = db
    .prepare(
      `SELECT l.client, l.user_agent, l.source AS via, ${sums} FROM access_log l
       WHERE l.timestamp >= ? GROUP BY 1, 2, 3`,
    )
    .all(since) as (Omit<Client, 'name'> & {
    client: string | null;
    user_agent: string | null;
  })[];

  const top = db
    .prepare(
      `SELECT l.stash_id AS id, COUNT(*) AS reads FROM access_log l
       WHERE l.timestamp >= ? AND ${isAgentReadSql('l')}
       GROUP BY 1 ORDER BY reads DESC, id LIMIT ?`,
    )
    .all(since, MAX_TOP) as { id: string; reads: number }[];

  return {
    since: `${since}T00:00:00.000Z`,
    days: all.map((day) => found.get(day) ?? { day, reads: 0, writes: 0 }),
    clients: sumClients(
      callers.map(({ client, user_agent, ...sum }) => ({
        ...sum,
        name: client || agentName(user_agent) || VIA_NAMES[sum.via],
      })),
    ),
    top: top.map(({ id, reads }) => ({ id, sign: names.get(id), reads })),
  };
}

function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** What a caller names itself, without version: `my-agent/2.1 (linux)` is `my-agent`. */
function agentName(userAgent: string | null): string {
  const [name] = (userAgent ?? '').split(/[/(;]/, 1);
  // Every browser says this.
  return name.trim() === 'Mozilla' ? '' : name.trim().slice(0, MAX_NAME);
}

/** One row per name and way in, the busiest first. */
function sumClients(rows: Client[]): Client[] {
  const clients = new Map<string, Client>();
  for (const row of rows) {
    if (row.reads + row.writes === 0) continue;
    const key = JSON.stringify([row.name, row.via]);
    const client = clients.get(key);
    if (client) {
      client.reads += row.reads;
      client.writes += row.writes;
    } else {
      clients.set(key, row);
    }
  }
  return [...clients.values()]
    .sort((a, b) => b.reads + b.writes - (a.reads + a.writes) || (a.name < b.name ? -1 : 1))
    .slice(0, MAX_CLIENTS);
}
