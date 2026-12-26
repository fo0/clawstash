import type { Stash, StashFile } from '../../../types';

export const ID = '11111111-1111-4111-8111-111111111111';

export const fileOf = (filename: string, content: string, more: Partial<StashFile> = {}) => ({
  id: filename,
  stash_id: ID,
  filename,
  content,
  language: '',
  sort_order: 0,
  attachment: false,
  encoding: 'utf8' as const,
  updated_at: '',
  ...more,
});

export const stashOf = (more: Partial<Stash> = {}): Stash => ({
  id: ID,
  name: 'Caddy',
  description: 'The way in',
  tags: ['proxy'],
  metadata: { owner: 'ops', port: 443 },
  state: 'Runs.',
  links: [],
  version: 7,
  archived: false,
  backup_enabled: true,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  files: [
    fileOf('notes.md', '# Caddy\n\none\ntwo\nthree\nfour\nfive\n', { language: 'markdown' }),
    fileOf('Caddyfile', 'example.com {\n}\n'),
  ],
  ...more,
});
