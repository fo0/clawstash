import crypto from 'crypto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ClawStashDB, type Stash } from '../../db';
import {
  BACKUP_UNHEALTHY_THRESHOLD,
  DEFAULT_BACKUP_SETTINGS,
  computeStashContentHash,
  readBackupHealth,
  runBackupSync,
  storeBackupToken,
  writeBackupSettings,
  type BackupRunResult,
} from '../backup-service';
import { BackupScheduler } from '../backup-scheduler';
import { resetEncryptionKeyCache } from '../backup-crypto';

const TEST_TOKEN = `ghp_${'x'.repeat(36)}`;

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Minimal in-memory implementation of the GitHub Git Data API surface the
 * sync engine uses: refs, commits, trees (with base_tree + deletions) and
 * blobs. Tracks call counts so tests can assert idempotence.
 */
class FakeGitHub {
  refs = new Map<string, string>();
  commits = new Map<
    string,
    {
      treeSha: string;
      message: string;
      parents: string[];
      author: { name: string; email: string } | null;
    }
  >();
  trees = new Map<string, Map<string, string>>();
  blobs = new Map<string, string>();
  /** Raw base64 payload of every blob upload, by sha — the bytes GitHub stores. */
  blobBase64 = new Map<string, string>();
  /** Path → blob sha for tree entries that referenced a blob (vs inline content). */
  treeBlobRefs = new Map<string, string>();
  totalCalls = 0;
  refUpdateCalls = 0;
  failNextRefUpdates = 0;
  /** When true, GET /git/trees responses report `truncated: true`. */
  truncateTree = false;
  failure: { match: RegExp; status: number; message: string } | null = null;
  private counter = 0;

  install() {
    vi.stubGlobal('fetch', async (url: string | URL, init: RequestInit = {}) =>
      this.handle(String(url), init),
    );
  }

  headPaths(branch: string): Map<string, string> {
    const head = this.refs.get(branch);
    if (!head) return new Map();
    const commit = this.commits.get(head)!;
    return new Map(this.trees.get(commit.treeSha)!);
  }

  commitMessages(branch: string): string[] {
    const messages: string[] = [];
    let sha = this.refs.get(branch);
    while (sha) {
      const commit = this.commits.get(sha)!;
      messages.push(commit.message);
      sha = commit.parents[0];
    }
    return messages;
  }

  private async handle(url: string, init: RequestInit): Promise<Response> {
    this.totalCalls++;
    const method = (init.method || 'GET').toUpperCase();
    const u = new URL(url);
    const path = u.pathname;
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

    if (this.failure && this.failure.match.test(`${method} ${path}`)) {
      return jsonResponse(this.failure.status, { message: this.failure.message });
    }

    let m = path.match(/\/git\/ref\/(.+)$/);
    if (method === 'GET' && m) {
      const branch = decodeURIComponent(m[1]).replace(/^heads\//, '');
      const sha = this.refs.get(branch);
      return sha
        ? jsonResponse(200, { object: { sha } })
        : jsonResponse(404, { message: 'Not Found' });
    }

    m = path.match(/\/git\/commits\/([^/]+)$/);
    if (method === 'GET' && m) {
      const commit = this.commits.get(m[1]);
      if (!commit) return jsonResponse(404, { message: 'Not Found' });
      return jsonResponse(200, { tree: { sha: commit.treeSha } });
    }

    m = path.match(/\/git\/trees\/([^/]+)$/);
    if (method === 'GET' && m) {
      const tree = this.trees.get(m[1]);
      if (!tree) return jsonResponse(404, { message: 'Not Found' });
      // A truncated listing mimics GitHub dropping entries for a huge repo:
      // the path set is incomplete, so the sync engine must skip stale-file
      // and stash-removal cleanup rather than delete blindly.
      return jsonResponse(200, {
        truncated: this.truncateTree,
        tree: this.truncateTree ? [] : [...tree.keys()].map((p) => ({ path: p, type: 'blob' })),
      });
    }

    if (method === 'POST' && path.endsWith('/git/blobs')) {
      const sha = `blob-${++this.counter}`;
      expect(body.encoding).toBe('base64');
      this.blobBase64.set(sha, String(body.content));
      this.blobs.set(sha, Buffer.from(String(body.content), 'base64').toString('utf8'));
      return jsonResponse(201, { sha });
    }

    if (method === 'POST' && path.endsWith('/git/trees')) {
      const base = body.base_tree ? this.trees.get(String(body.base_tree)) : undefined;
      const tree = new Map(base ?? []);
      for (const entry of body.tree as {
        path: string;
        sha?: string | null;
        content?: string;
      }[]) {
        if (entry.sha === null) tree.delete(entry.path);
        else if (entry.content !== undefined) tree.set(entry.path, entry.content);
        else {
          tree.set(entry.path, this.blobs.get(entry.sha!) ?? '');
          this.treeBlobRefs.set(entry.path, entry.sha!);
        }
      }
      const sha = `tree-${++this.counter}`;
      this.trees.set(sha, tree);
      return jsonResponse(201, { sha });
    }

    if (method === 'POST' && path.endsWith('/git/commits')) {
      const sha = `commit-${++this.counter}`;
      this.commits.set(sha, {
        treeSha: String(body.tree),
        message: String(body.message),
        parents: (body.parents as string[]) ?? [],
        author: (body.author as { name: string; email: string } | undefined) ?? null,
      });
      return jsonResponse(201, { sha });
    }

    if (method === 'POST' && path.endsWith('/git/refs')) {
      const branch = String(body.ref).replace(/^refs\/heads\//, '');
      if (this.refs.has(branch)) {
        return jsonResponse(422, { message: 'Reference already exists' });
      }
      this.refs.set(branch, String(body.sha));
      return jsonResponse(201, {});
    }

    m = path.match(/\/git\/refs\/(.+)$/);
    if (method === 'PATCH' && m) {
      this.refUpdateCalls++;
      if (this.failNextRefUpdates > 0) {
        this.failNextRefUpdates--;
        return jsonResponse(422, { message: 'Update is not a fast forward' });
      }
      const branch = decodeURIComponent(m[1]).replace(/^heads\//, '');
      this.refs.set(branch, String(body.sha));
      return jsonResponse(200, {});
    }

    return jsonResponse(500, { message: `FakeGitHub: unhandled ${method} ${path}` });
  }
}

let db: ClawStashDB;
let fake: FakeGitHub;

function configureBackup(overrides: Partial<typeof DEFAULT_BACKUP_SETTINGS> = {}) {
  writeBackupSettings(db, {
    ...DEFAULT_BACKUP_SETTINGS,
    enabled: true,
    repoOwner: 'owner',
    repoName: 'repo',
    ...overrides,
  });
  storeBackupToken(db, TEST_TOKEN, {
    method: 'pat',
    login: 'octo',
    connectedAt: new Date().toISOString(),
  });
}

beforeEach(() => {
  vi.stubEnv('CLAWSTASH_ENCRYPTION_KEY', 'cd'.repeat(32));
  resetEncryptionKeyCache();
  db = new ClawStashDB(':memory:');
  fake = new FakeGitHub();
  fake.install();
});

afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetEncryptionKeyCache();
});

describe('runBackupSync — binary files (#802)', () => {
  const BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x10]);

  it('writes base64 files to the repo as their real bytes', async () => {
    configureBackup();
    const stash = db.createStash({
      name: 'Bin',
      files: [
        { filename: 'shot.png', content: BYTES.toString('base64'), encoding: 'base64' },
        { filename: 'notes.md', content: 'text' },
      ],
    });
    expect((await runBackupSync(db, 'manual')).status).toBe('success');

    const path = `stashes/${stash.id}/files/shot.png`;
    const sha = fake.treeBlobRefs.get(path);
    expect(sha).toBeDefined();
    // The blob payload decodes to the file's bytes — not to its base64 text.
    expect(Buffer.from(fake.blobBase64.get(sha!)!, 'base64').equals(BYTES)).toBe(true);
    // Small text files are still inlined as before.
    expect(fake.treeBlobRefs.has(`stashes/${stash.id}/files/notes.md`)).toBe(false);

    const envelope = JSON.parse(fake.headPaths('main').get(`stashes/${stash.id}/stash.json`)!);
    expect(envelope.files[0]).toMatchObject({
      filename: 'shot.png',
      size: BYTES.length,
      attachment: true,
      encoding: 'base64',
    });

    // Idempotent: nothing changed, so the next run makes no GitHub calls.
    const callsBefore = fake.totalCalls;
    expect((await runBackupSync(db, 'scheduled')).status).toBe('skipped');
    expect(fake.totalCalls).toBe(callsBefore);
  });

  it('hashes plain text files exactly as before the attachment fields existed', () => {
    const stash = db.createStash({ name: 'T', files: [{ filename: 'a.md', content: 'x' }] });
    const s = db.getStash(stash.id)!;
    const legacy = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          name: s.name,
          description: s.description,
          tags: s.tags,
          metadata: s.metadata,
          archived: s.archived,
          files: s.files.map((f) => [f.filename, f.language, f.content]),
        }),
        'utf8',
      )
      .digest('hex');
    expect(computeStashContentHash(s)).toBe(legacy);
  });

  it('treats an attachment flip as a change worth a commit', async () => {
    configureBackup();
    const stash = db.createStash({ name: 'Flip', files: [{ filename: 'a.md', content: 'x' }] });
    await runBackupSync(db, 'manual');
    const before = computeStashContentHash(db.getStash(stash.id)!);

    db.updateStash(stash.id, { files: [{ filename: 'a.md', content: 'x', attachment: true }] });
    expect(computeStashContentHash(db.getStash(stash.id)!)).not.toBe(before);
    const result = await runBackupSync(db, 'mutation');
    expect(result.status).toBe('success');
    expect(result.synced).toBe(1);
  });
});

describe('runBackupSync — links between stashes (#860)', () => {
  const file = (over: Partial<Stash['files'][number]>): Stash['files'][number] => ({
    id: 'f1',
    stash_id: 'aaaaaaaa-1111-4111-8111-111111111111',
    filename: 'notes.md',
    content: '# Proxy\n\nPort 443.\n',
    language: 'markdown',
    sort_order: 0,
    attachment: false,
    encoding: 'utf8',
    updated_at: '2026-01-03T00:00:00.000Z',
    ...over,
  });
  const PLAIN: Stash = {
    id: 'aaaaaaaa-1111-4111-8111-111111111111',
    name: 'Reverse proxy',
    description: 'How the proxy is set up',
    tags: ['caddy', 'proxy'],
    metadata: { owner: 'ops' },
    version: 3,
    archived: false,
    backup_enabled: true,
    created_at: '2026-01-02T00:00:00.000Z',
    updated_at: '2026-01-03T00:00:00.000Z',
    files: [
      file({}),
      file({
        id: 'f2',
        filename: 'logo.bin',
        content: 'QUJD',
        language: '',
        sort_order: 1,
        attachment: true,
        encoding: 'base64',
      }),
    ],
  };
  const LINKS: NonNullable<Stash['links']> = [
    { to: 'bbbbbbbb-2222-4222-8222-222222222222', as: 'see', name: 'Login' },
    { to: 'cccccccc-3333-4333-8333-333333333333', as: 'part_of', name: 'Server' },
  ];

  it('keeps the hash of a stash without links', () => {
    // Taken before links existed. A different value here means that every
    // install commits every stash again after its update.
    const pinned = '19a0b2aec26dd6ed0038882fd8546f9028f1f8f738d160f3dc1a9106419e9ac1';
    expect(computeStashContentHash(PLAIN)).toBe(pinned);
    expect(computeStashContentHash({ ...PLAIN, links: [] })).toBe(pinned);
  });

  it('hashes links by target and kind, whatever their order or the name of the target', () => {
    const hash = (links: Stash['links']) => computeStashContentHash({ ...PLAIN, links });
    const linked = hash(LINKS);
    expect(linked).not.toBe(hash([]));
    expect(hash([...LINKS].reverse())).toBe(linked);
    expect(hash(LINKS.map((l) => ({ ...l, name: 'Renamed' })))).toBe(linked);
    expect(hash([{ ...LINKS[0], as: 'replaces' }, LINKS[1]])).not.toBe(linked);
  });

  it('commits a stash when its links change and writes them to stash.json', async () => {
    configureBackup();
    const files = [{ filename: 'a.md', content: 'x' }];
    const target = db.createStash({ name: 'Login', files });
    const stash = db.createStash({ name: 'Proxy', files });
    const envelope = (id: string) =>
      JSON.parse(fake.headPaths('main').get(`stashes/${id}/stash.json`)!);
    await runBackupSync(db, 'manual');
    expect(envelope(stash.id)).not.toHaveProperty('links');

    db.updateStash(stash.id, { links: [{ to: target.id, as: 'see' }] });
    expect((await runBackupSync(db, 'mutation')).synced).toBe(1);
    expect(envelope(stash.id).links).toEqual([{ to: target.id, as: 'see' }]);
    expect(envelope(target.id)).not.toHaveProperty('links');
    expect((await runBackupSync(db, 'scheduled')).status).toBe('skipped');

    // Deleting the target takes the link with it, so the stash commits once more.
    // Through the scheduler, which decides what a run looks at.
    let run: Promise<BackupRunResult> | undefined;
    const scheduler = new BackupScheduler({
      debounceMs: 0,
      runner: (trigger, opts) => (run = runBackupSync(db, trigger, opts)),
    });
    scheduler.attach(db);
    db.deleteStash(target.id);
    await vi.waitFor(() => expect(run).toBeDefined());
    expect(await run).toMatchObject({ synced: 1, removed: 1 });
    expect(envelope(stash.id)).not.toHaveProperty('links');
    scheduler.stop();
  });

  it.each(['remove', 'keep'] as const)(
    'a delete no run has followed is caught up with, delete mode "%s"',
    async (deleteMode) => {
      configureBackup({ deleteMode });
      const create = (name: string) => db.createStash({ name, files: [] }).id;
      const [target, stash, other] = ['Login', 'Proxy', 'Other'].map(create);
      db.updateStash(stash, { links: [{ to: target, as: 'see' }] });
      await runBackupSync(db, 'manual');
      const paths = () => fake.headPaths('main');

      // By the stdio process, or the web process ended within the delay.
      db.deleteStash(target);
      expect(await runBackupSync(db, 'mutation', { stashIds: [other] })).toMatchObject({
        ...{ synced: 0, removed: 1 },
      });
      expect(paths().has(`stashes/${target}/stash.json`)).toBe(deleteMode === 'keep');
      expect((await runBackupSync(db, 'scheduled')).synced).toBe(1);
      expect(paths().get(`stashes/${stash}/stash.json`)).not.toContain(target);
    },
  );
});

describe('a stash that is out of the backup', () => {
  let scheduler: BackupScheduler;
  let stash: string;
  const state = () => db.getBackupState(stash)?.state;
  beforeEach(() => {
    configureBackup();
    stash = db.createStash({ name: 'Proxy', files: [] }).id;
    // Its own runs come too late for a test: what waits is seen as it is.
    scheduler = new BackupScheduler();
    scheduler.attach(db);
  });
  afterEach(() => scheduler.stop());

  it('never waits, neither after an edit nor when what it links to is deleted', async () => {
    const target = db.createStash({ name: 'Login', files: [] }).id;
    db.setStashNotes(stash, { links: [{ to: target, as: 'see' }], backup_enabled: false });
    await runBackupSync(db, 'manual');
    db.updateStash(stash, { name: 'Proxy 2' });
    expect(state()).toBeUndefined();
    db.deleteStash(target);
    expect(state()).toBeUndefined();
  });

  it('waits no longer when it did before', async () => {
    db.updateStash(stash, { name: 'Proxy 2' });
    expect(state()).toBe('pending');
    db.setStashNotes(stash, { backup_enabled: false });
    expect(await runBackupSync(db, 'mutation', { stashIds: [stash] })).toMatchObject({
      status: 'skipped',
    });
    expect(state()).toBeUndefined();
  });

  it('is backed up as it is now once it is in again', async () => {
    const path = `stashes/${stash}/stash.json`;
    await runBackupSync(db, 'manual');
    db.setStashNotes(stash, { backup_enabled: false });
    expect(await runBackupSync(db, 'mutation', { stashIds: [stash] })).toMatchObject({
      removed: 1,
    });
    db.updateStash(stash, { name: 'Proxy 2' });
    db.setStashNotes(stash, { backup_enabled: true });
    expect(state()).toBe('pending');
    await runBackupSync(db, 'mutation', { stashIds: [stash] });
    expect(state()).toBe('idle');
    expect(fake.headPaths('main').get(path)).toContain('Proxy 2');

    // Out, changed and in again before any run.
    db.setStashNotes(stash, { backup_enabled: false });
    db.updateStash(stash, { name: 'Proxy 3' });
    db.setStashNotes(stash, { backup_enabled: true });
    expect(state()).toBe('pending');
    await runBackupSync(db, 'mutation', { stashIds: [stash] });
    expect(fake.headPaths('main').get(path)).toContain('Proxy 3');
  });
});

describe('runBackupSync', () => {
  it('first sync creates the branch with envelope, raw files and INDEX.md', async () => {
    configureBackup();
    const stash = db.createStash({
      name: 'Alpha',
      description: 'first',
      tags: ['t1'],
      files: [
        { filename: 'a.txt', content: 'hello' },
        { filename: 'b.md', content: '# hi' },
      ],
    });

    const result = await runBackupSync(db, 'manual');
    expect(result.status).toBe('success');
    expect(result.synced).toBe(1);

    const paths = fake.headPaths('main');
    expect(paths.get(`stashes/${stash.id}/files/a.txt`)).toBe('hello');
    expect(paths.get(`stashes/${stash.id}/files/b.md`)).toBe('# hi');
    expect(paths.has('stashes/INDEX.md')).toBe(true);
    expect(paths.get('stashes/INDEX.md')).toContain('Alpha');

    const envelope = JSON.parse(paths.get(`stashes/${stash.id}/stash.json`)!);
    expect(envelope.id).toBe(stash.id);
    expect(envelope.name).toBe('Alpha');
    expect(envelope.files).toHaveLength(2);

    expect(fake.commitMessages('main')).toEqual(['stash: create Alpha']);

    const state = db.getBackupState(stash.id)!;
    expect(state.state).toBe('idle');
    expect(state.content_hash).toBe(computeStashContentHash(db.getStash(stash.id)!));
    expect(state.last_commit_sha).toBe(result.commitSha);

    const log = db.getBackupLog();
    expect(log.some((e) => e.stash_id === stash.id && e.action === 'create')).toBe(true);
    expect(log.some((e) => e.stash_id === null && e.status === 'success')).toBe(true);
    expect(readBackupHealth(db).lastRunStatus).toBe('success');
  });

  it('a run without changes is a no-op without any GitHub calls', async () => {
    configureBackup();
    db.createStash({ name: 'Alpha', files: [{ filename: 'a.txt', content: 'x' }] });
    await runBackupSync(db, 'manual');

    const callsBefore = fake.totalCalls;
    const result = await runBackupSync(db, 'scheduled');
    expect(result.status).toBe('skipped');
    expect(fake.totalCalls).toBe(callsBefore);
    expect(db.getBackupLog().some((e) => e.status === 'skipped')).toBe(true);
  });

  it('updates commit once and clean up files removed from the stash', async () => {
    configureBackup();
    const stash = db.createStash({
      name: 'Alpha',
      files: [
        { filename: 'a.txt', content: 'old' },
        { filename: 'b.txt', content: 'keep?' },
      ],
    });
    await runBackupSync(db, 'manual');

    db.updateStash(stash.id, { name: 'Alpha2', files: [{ filename: 'c.txt', content: 'new' }] });
    const result = await runBackupSync(db, 'mutation');
    expect(result.status).toBe('success');

    const paths = fake.headPaths('main');
    expect(paths.has(`stashes/${stash.id}/files/a.txt`)).toBe(false);
    expect(paths.has(`stashes/${stash.id}/files/b.txt`)).toBe(false);
    expect(paths.get(`stashes/${stash.id}/files/c.txt`)).toBe('new');
    expect(paths.get('stashes/INDEX.md')).toContain('Alpha2');
    expect(fake.commitMessages('main')[0]).toBe('stash: update Alpha2');
  });

  it('removes deleted stashes from the repo (catch-up without mutation hook)', async () => {
    configureBackup();
    const a = db.createStash({ name: 'Keep', files: [{ filename: 'k.txt', content: 'k' }] });
    const b = db.createStash({ name: 'Gone', files: [{ filename: 'g.txt', content: 'g' }] });
    await runBackupSync(db, 'manual');

    db.deleteStash(b.id); // no listener attached → next run detects the orphaned state row
    const result = await runBackupSync(db, 'scheduled');
    expect(result.status).toBe('success');
    expect(result.removed).toBe(1);

    const paths = fake.headPaths('main');
    expect(paths.has(`stashes/${a.id}/files/k.txt`)).toBe(true);
    expect([...paths.keys()].some((p) => p.includes(b.id))).toBe(false);
    expect(paths.get('stashes/INDEX.md')).not.toContain('Gone');
    expect(db.getBackupState(b.id)).toBeNull();
    expect(fake.commitMessages('main')[0]).toBe('stash: delete Gone');
  });

  it('delete mode "keep" clears state but leaves the mirrored files', async () => {
    configureBackup({ deleteMode: 'keep' });
    const stash = db.createStash({ name: 'Kept', files: [{ filename: 'k.txt', content: 'k' }] });
    await runBackupSync(db, 'manual');
    const messagesBefore = fake.commitMessages('main').length;

    db.deleteStash(stash.id);
    const result = await runBackupSync(db, 'manual');
    expect(result.status).toBe('success');
    expect(result.removed).toBe(1);
    expect(fake.headPaths('main').has(`stashes/${stash.id}/files/k.txt`)).toBe(true);
    expect(fake.commitMessages('main')).toHaveLength(messagesBefore);
    expect(db.getBackupState(stash.id)).toBeNull();
  });

  it('opting a stash out removes its mirror; opting back in re-adds it', async () => {
    configureBackup();
    const stash = db.createStash({ name: 'Toggle', files: [{ filename: 't.txt', content: 't' }] });
    await runBackupSync(db, 'manual');

    db.setStashNotes(stash.id, { backup_enabled: false });
    await runBackupSync(db, 'manual');
    expect([...fake.headPaths('main').keys()].some((p) => p.includes(stash.id))).toBe(false);

    db.setStashNotes(stash.id, { backup_enabled: true });
    const result = await runBackupSync(db, 'manual');
    expect(result.synced).toBe(1);
    expect(fake.headPaths('main').get(`stashes/${stash.id}/files/t.txt`)).toBe('t');
  });

  it('retries on a non-fast-forward ref update (last writer wins)', async () => {
    configureBackup();
    const stash = db.createStash({ name: 'Race', files: [{ filename: 'r.txt', content: '1' }] });
    await runBackupSync(db, 'manual');

    db.updateStash(stash.id, { files: [{ filename: 'r.txt', content: '2' }] });
    fake.failNextRefUpdates = 1;
    const result = await runBackupSync(db, 'manual');
    expect(result.status).toBe('success');
    expect(fake.refUpdateCalls).toBe(2);
    expect(fake.headPaths('main').get(`stashes/${stash.id}/files/r.txt`)).toBe('2');
  });

  it('gives up after exhausting the ref-update retries', async () => {
    configureBackup();
    const stash = db.createStash({ name: 'Lost', files: [{ filename: 'l.txt', content: '1' }] });
    await runBackupSync(db, 'manual'); // first run creates the branch + state row

    db.updateStash(stash.id, { files: [{ filename: 'l.txt', content: '2' }] });
    fake.failNextRefUpdates = 3; // MAX_REF_UPDATE_ATTEMPTS
    const result = await runBackupSync(db, 'manual');
    expect(result.status).toBe('error');
    expect(fake.refUpdateCalls).toBe(3);
    expect(db.getBackupState(stash.id)!.state).toBe('error');
    expect(readBackupHealth(db).consecutiveFailures).toBe(1);
  });

  it('reports unhealthy after three consecutive failed runs', async () => {
    configureBackup();
    db.createStash({ name: 'Sick', files: [{ filename: 's.txt', content: 's' }] });
    fake.failure = { match: /POST .*\/git\/trees$/, status: 500, message: 'down' };
    for (let i = 0; i < BACKUP_UNHEALTHY_THRESHOLD; i++) {
      expect((await runBackupSync(db, 'scheduled')).status).toBe('error');
    }
    expect(readBackupHealth(db).consecutiveFailures).toBe(BACKUP_UNHEALTHY_THRESHOLD);
  });

  it('records redacted errors and recovers on the next successful run', async () => {
    configureBackup();
    const stash = db.createStash({ name: 'Boom', files: [{ filename: 'b.txt', content: 'b' }] });
    await runBackupSync(db, 'manual');

    db.updateStash(stash.id, { files: [{ filename: 'b.txt', content: 'b2' }] });
    fake.failure = {
      match: /POST .*\/git\/trees$/,
      status: 500,
      message: `server exploded ${TEST_TOKEN}`,
    };
    const result = await runBackupSync(db, 'scheduled');
    expect(result.status).toBe('error');
    expect(result.message).not.toContain(TEST_TOKEN);
    expect(result.message).toContain('[redacted]');

    const state = db.getBackupState(stash.id)!;
    expect(state.state).toBe('error');
    expect(state.error).not.toContain(TEST_TOKEN);
    const health = readBackupHealth(db);
    expect(health.consecutiveFailures).toBe(1);
    expect(health.lastError).not.toContain(TEST_TOKEN);

    fake.failure = null;
    const retry = await runBackupSync(db, 'scheduled');
    expect(retry.status).toBe('success');
    expect(db.getBackupState(stash.id)!.state).toBe('idle');
    expect(readBackupHealth(db).consecutiveFailures).toBe(0);
  });

  it('reports not_configured without a token/repo and gates automatic runs on the master switch', async () => {
    expect((await runBackupSync(db, 'manual')).status).toBe('not_configured');

    configureBackup({ enabled: false });
    db.createStash({ name: 'X', files: [{ filename: 'x.txt', content: 'x' }] });
    expect((await runBackupSync(db, 'scheduled')).status).toBe('not_configured');
    expect((await runBackupSync(db, 'mutation')).status).toBe('not_configured');
    // Manual runs work while automation is paused.
    expect((await runBackupSync(db, 'manual')).status).toBe('success');
  });

  it('a scoped run only pushes the requested stash', async () => {
    configureBackup();
    const g = db.createStash({ name: 'G', files: [{ filename: 'g.txt', content: 'g' }] });
    const h = db.createStash({ name: 'H', files: [{ filename: 'h.txt', content: 'h' }] });

    const scoped = await runBackupSync(db, 'manual', { stashIds: [g.id] });
    expect(scoped.synced).toBe(1);
    const paths = fake.headPaths('main');
    expect(paths.has(`stashes/${g.id}/files/g.txt`)).toBe(true);
    expect([...paths.keys()].some((p) => p.includes(h.id))).toBe(false);

    const full = await runBackupSync(db, 'manual');
    expect(full.synced).toBe(1);
    expect(fake.headPaths('main').has(`stashes/${h.id}/files/h.txt`)).toBe(true);
  });

  it('escapes markdown metacharacters in INDEX.md stash names (backslash first)', async () => {
    configureBackup();
    db.createStash({ name: 'A|B\\', files: [{ filename: 'x.txt', content: 'x' }] });
    await runBackupSync(db, 'manual');
    const index = fake.headPaths('main').get('stashes/INDEX.md')!;
    // `A|B\` → backslash doubled, pipe escaped: `A\|B\\` — the cell cannot
    // break the table or re-arm the delimiter pipe.
    expect(index).toContain('| A\\|B\\\\ |');
    expect(index).not.toContain('| A|B');
  });

  it('folds every line ending in an INDEX.md stash name, a lone CR included', async () => {
    configureBackup();
    db.createStash({
      name: 'One\rTwo\r\nThree\nFour',
      files: [{ filename: 'x.txt', content: 'x' }],
    });
    await runBackupSync(db, 'manual');
    const index = fake.headPaths('main').get('stashes/INDEX.md')!;
    // CommonMark ends a line at LF, CRLF and a lone CR — any of them left in
    // the cell would cut the table row in two.
    expect(index).toContain('| One Two Three Four |');
    expect(index).not.toContain('\r');
  });

  it('uses the configured path prefix and commit author', async () => {
    configureBackup({ pathPrefix: 'mirror/clawstash', commitAuthorName: 'Backup Bot' });
    db.createStash({ name: 'P', files: [{ filename: 'p.txt', content: 'p' }] });
    await runBackupSync(db, 'manual');
    const paths = fake.headPaths('main');
    expect([...paths.keys()].every((p) => p.startsWith('mirror/clawstash/'))).toBe(true);
    expect(paths.has('mirror/clawstash/INDEX.md')).toBe(true);
    // toMatchObject: the client adds a `date` field to the author payload.
    const head = fake.commits.get(fake.refs.get('main')!)!;
    expect(head.author).toMatchObject({
      name: 'Backup Bot',
      email: DEFAULT_BACKUP_SETTINGS.commitAuthorEmail,
    });
  });

  it('force re-pushes an unchanged stash (new commit despite a matching hash)', async () => {
    configureBackup();
    const stash = db.createStash({ name: 'Force', files: [{ filename: 'f.txt', content: 'f' }] });
    await runBackupSync(db, 'manual');
    const commitsBefore = fake.commitMessages('main').length;

    // No content change → a normal run would skip. force overrides the hash check.
    const result = await runBackupSync(db, 'manual', { force: true });
    expect(result.status).toBe('success');
    expect(result.synced).toBe(1);
    expect(fake.commitMessages('main').length).toBe(commitsBefore + 1);
    // The stash already had a synced state row, so the action is an update.
    expect(fake.commitMessages('main')[0]).toBe('stash: update Force');
    expect(db.getBackupState(stash.id)!.state).toBe('idle');
  });

  it('normalizes a stuck error/pending row to idle without touching the repo', async () => {
    configureBackup();
    const stash = db.createStash({ name: 'Stuck', files: [{ filename: 's.txt', content: 's' }] });
    await runBackupSync(db, 'manual');
    const hash = db.getBackupState(stash.id)!.content_hash;

    // Simulate a row stuck in error while the content still matches the last
    // sync (e.g. a no-op update flipped it). The next run must clear it.
    db.recordBackupErrors([stash.id], 'transient failure');
    expect(db.getBackupState(stash.id)!.state).toBe('error');

    const callsBefore = fake.totalCalls;
    const result = await runBackupSync(db, 'scheduled');
    expect(result.status).toBe('skipped');
    // No GitHub write calls — the row was healed locally.
    expect(fake.totalCalls).toBe(callsBefore);

    const state = db.getBackupState(stash.id)!;
    expect(state.state).toBe('idle');
    expect(state.error).toBeNull();
    expect(state.content_hash).toBe(hash);
  });

  it('skips stale-file cleanup when the repo tree listing is truncated', async () => {
    configureBackup();
    const stash = db.createStash({
      name: 'Big',
      files: [
        { filename: 'a.txt', content: 'old' },
        { filename: 'b.txt', content: 'keep' },
      ],
    });
    await runBackupSync(db, 'manual');
    expect(fake.headPaths('main').has(`stashes/${stash.id}/files/a.txt`)).toBe(true);

    // The tree is now reported truncated, so the sync engine cannot see the
    // existing paths and must not emit deletions. Removing a.txt from the
    // stash therefore leaves the stale a.txt mirrored in the repo.
    fake.truncateTree = true;
    db.updateStash(stash.id, { files: [{ filename: 'b.txt', content: 'keep' }] });
    const result = await runBackupSync(db, 'mutation');
    expect(result.status).toBe('success');

    const paths = fake.headPaths('main');
    // a.txt survives (cleanup skipped) even though it is gone from the stash.
    expect(paths.has(`stashes/${stash.id}/files/a.txt`)).toBe(true);
    // The kept file is still present and the state is healthy.
    expect(paths.get(`stashes/${stash.id}/files/b.txt`)).toBe('keep');
    expect(db.getBackupState(stash.id)!.state).toBe('idle');
  });
});
