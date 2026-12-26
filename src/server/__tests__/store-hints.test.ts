import { expect, it } from 'vitest';
import { ClawStashDB } from '../db';

it('names what could be tidied in the store', () => {
  const db = new ClawStashDB(':memory:');
  const add = (name: string, tags: string[] = [], metadata: Record<string, unknown> = {}) =>
    db.createStash({ name, tags, metadata, files: [{ filename: 'a.md', content: 'x' }] });
  const old = add('Guide [Deprecated]', ['home-lab', 'access'], { state: 'Replaced.' });
  add('Notes', ['HomeLabs', 'homelab', 'acces'], { state: ' \n' });
  add('Plan', ['homelab', 'network', 'dns'], { state: 5 });
  db.archiveStash(add('Shelved [archived]', ['Networks', 'dn']).id, true);

  expect(db.getStoreHints()).toEqual({
    with_state: 1,
    named_ended: [{ id: old.id, name: 'Guide [Deprecated]' }],
    similar_tags: [
      [
        { tag: 'homelab', count: 2 },
        { tag: 'HomeLabs', count: 1 },
        { tag: 'home-lab', count: 1 },
      ],
      [
        { tag: 'Networks', count: 1 },
        { tag: 'network', count: 1 },
      ],
    ],
  });
  db.close();
});
