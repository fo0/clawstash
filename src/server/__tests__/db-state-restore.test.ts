import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClawStashDB } from '../db';
import { ImportStashVersionRowSchema } from '../validation';

/**
 * Whether `metadata.state` came from a `state` write or is a field of the user
 * decides what becomes of it later. That has to survive a restore and an import.
 */
let db: ClawStashDB;
beforeEach(() => {
  db = new ClawStashDB(':memory:');
});
afterEach(() => db.close());

const file = (content: string) => ({ filename: 'README.md', content });
const create = (input: object) => db.createStash({ name: 'Caddy', files: [file('one')], ...input });
const metadataText = (id: string) =>
  db.knowledge.db.prepare('SELECT metadata FROM stashes WHERE id = ?').pluck().get(id);

/** The state stays with new metadata, and another one makes no version. */
function expectState(id: string, state: string): void {
  const { version } = db.getStash(id)!;
  expect(db.updateStash(id, { metadata: { k: 9 } })!.metadata).toEqual({ k: 9, state });
  expect(db.updateStash(id, { state: 'Later.' })!.version).toBe(version + 1);
}

describe('after a restore', () => {
  it('a state is a state again, from version 1 and from a later one', () => {
    const { id } = create({ metadata: { k: 1 }, state: 'One.' });
    db.updateStash(id, { files: [file('two')], state: 'Two.' });
    db.updateStash(id, { files: [file('three')], state: 'Three.' });
    db.restoreStashVersion(id, 1);
    expectState(id, 'One.');
    db.restoreStashVersion(id, 2);
    expectState(id, 'Two.');
  });

  it('so is one written while version 1 was live, and one of the live version', () => {
    const { id } = create({});
    db.updateStash(id, { state: 'One, later.' });
    db.updateStash(id, { files: [file('two')], state: 'Two.' });
    db.restoreStashVersion(id, 2);
    expect(db.getStash(id)).toMatchObject({ version: 3, state: 'Two.' });
    expectState(id, 'Two.');
    db.restoreStashVersion(id, 1);
    expectState(id, 'One, later.');
  });

  it("a user's own field is their own again", () => {
    const { id } = create({ metadata: { state: 'open' } });
    db.updateStash(id, { state: 'Runs.' });
    const { version } = db.restoreStashVersion(id, 1)!;
    expect(db.updateStash(id, { state: 'Moved.' })!.version).toBe(version + 1);
    db.restoreStashVersion(id, 1);
    expect(db.updateStash(id, { metadata: { k: 1 } })!.metadata).toEqual({ k: 1 });
  });

  it('the metadata are the same text as before', () => {
    for (const metadata of [
      { b: 1, state: 'mine', a: 2 },
      { b: 1, a: 2 },
    ]) {
      const { id } = create({ metadata });
      db.updateStash(id, { files: [file('two')], state: 'Two.' });
      db.restoreStashVersion(id, 1);
      expect(metadataText(id)).toBe(JSON.stringify(metadata));
    }
  });
});

it.each([['open'], [' open ']])('a state that says what the user wrote (%j) is a state', (own) => {
  const { id } = create({ metadata: { k: 1, state: own } });
  expect(db.setStashNotes(id, { state: 'open' })).toMatchObject({ changed: null });
  expect(db.updateStash(id, { metadata: { k: 2 } })!).toMatchObject({ version: 2, state: 'open' });
  db.restoreStashVersion(id, 1);
  expect(db.updateStash(id, { metadata: { k: 3 } })!).toMatchObject({ state: 'open' });
});

describe("a user's own text that says what a state said before", () => {
  /** A state, then two texts of the user's own, the second one equal to the state. */
  function reused(): string {
    const { id } = create({ state: 'open' });
    db.updateStash(id, { metadata: { state: 'waiting' } });
    db.updateStash(id, { metadata: { k: 2, state: 'open' } });
    return id;
  }

  it('goes with new metadata, and a state over it makes a version', () => {
    const id = reused();
    expect(db.updateStash(id, { metadata: { k: 3 } })!.metadata).toEqual({ k: 3 });
    const other = reused();
    expect(db.updateStash(other, { state: 'done' })!.version).toBe(4);
    expect(db.getStashVersion(other, 3)!.metadata).toEqual({ k: 2, state: 'open' });
  });

  it('is still their own after a restore and an import, and the state a state', () => {
    const id = reused();
    db.importAllData(db.exportAllData());
    db.updateStash(id, { files: [file('two')], state: 'done' });
    db.restoreStashVersion(id, 3);
    expect(db.updateStash(id, { metadata: { k: 3 } })!.metadata).toEqual({ k: 3 });
    db.restoreStashVersion(id, 1);
    expectState(id, 'open');
  });

  it('is so as well where the state was taken away in between', () => {
    for (const state of [null, '', { phase: 3 }]) {
      const { id } = create({ state: 'open' });
      db.updateStash(id, { metadata: { state } });
      db.updateStash(id, { metadata: { state: 'open' } });
      expect(db.updateStash(id, { metadata: { k: 3 } })!.metadata).toEqual({ k: 3 });
    }
  });

  it('but metadata sent back as they were leave the state a state', () => {
    const { id } = create({ metadata: { k: 1 }, state: 'open' });
    const { metadata } = db.getStash(id)!;
    db.updateStash(id, { metadata: { ...metadata, k: 2 } });
    expectState(id, 'open');
  });
});

it('an export carries it with every version, an older one lacks it', () => {
  const { id } = create({ state: 'One.' });
  db.updateStash(id, { files: [file('two')], state: 'Two.' });
  db.updateStash(id, { files: [file('three')], state: 'Three.' });
  const exported = db.exportAllData();
  expect(exported.stash_versions.map((row) => row.state_written)).toEqual(['One.', 'Two.']);
  for (const row of exported.stash_versions) {
    expect(ImportStashVersionRowSchema.safeParse(row).data).toHaveProperty('state_written');
  }
  const wrong = { ...exported.stash_versions[0], state_written: {} };
  expect(ImportStashVersionRowSchema.safeParse(wrong).success).toBe(false);

  db.importAllData(exported);
  db.restoreStashVersion(id, 2);
  expectState(id, 'Two.');

  const stash_versions = exported.stash_versions.map(({ state_written: _new, ...row }) => row);
  db.importAllData({ ...exported, stash_versions });
  expect(db.exportAllData().stash_versions.map((row) => row.state_written)).toEqual([null, null]);
});
