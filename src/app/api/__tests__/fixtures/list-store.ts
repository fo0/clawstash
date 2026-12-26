import type { ClawStashDB } from '@/server/db';

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const day = (n: number) => `2026-03-0${n}T10:00:00.000Z`;

const STASHES = [
  { n: 1, name: 'Reverse Proxy', tags: ['caddy', 'ops'], text: 'caddy listens on 443\n' },
  { n: 2, name: 'Größe der Ablage', tags: ['ops'], text: 'Übersicht: 12 GB, caddy läuft\n' },
  { n: 3, name: 'Login', tags: ['keycloak'], text: '# Login\n\nkeycloak runs behind caddy\n' },
  { n: 4, name: 'Old Proxy', tags: ['caddy'], text: 'nginx before caddy\n', archived: 1 },
];

/** The store that `list-answers.json` was written from, with the code of b48a8b2. */
export function fillListStore(db: ClawStashDB): void {
  db.importAllData({
    stashes: STASHES.map(({ n, name, tags, archived }) => ({
      id: id(n),
      name,
      description: `About ${name}`,
      tags: JSON.stringify(tags),
      metadata: '{"state":"Runs."}',
      version: 1,
      archived: archived ?? 0,
      created_at: day(n),
      updated_at: day(5 - n),
    })),
    stash_files: STASHES.map(({ n, text }) => ({
      id: `file-${n}`,
      stash_id: id(n),
      filename: 'notes.md',
      content: text,
      language: 'markdown',
      sort_order: 0,
      updated_at: day(n),
    })),
    stash_versions: [],
    stash_version_files: [],
  });
}
