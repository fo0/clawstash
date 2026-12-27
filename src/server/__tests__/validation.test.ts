import crypto from 'crypto';
import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { TOOL_DEFS, getToolDef } from '../tool-defs';
import {
  CreateStashSchema,
  CreateTokenSchema,
  UpdateStashSchema,
  ImportStashRowSchema,
  ImportStashFileRowSchema,
  ImportStashVersionRowSchema,
  ImportStashVersionFileRowSchema,
  MAX_METADATA_DEPTH,
  MAX_METADATA_KEYS,
  MAX_RECORD_ID_LENGTH,
  MAX_TOKEN_SCOPES,
  MAX_TOKEN_EXPIRY_DAYS,
  maxObjectDepth,
  hasUniqueFilenames,
  isValidFilename,
  isValidRecordId,
  DUPLICATE_FILENAME_MESSAGE,
  formatZodPath,
  formatZodError,
  GithubRepoNameSchema,
} from '../validation';

describe('maxObjectDepth', () => {
  it('primitives count as depth 1', () => {
    expect(maxObjectDepth('a')).toBe(1);
    expect(maxObjectDepth(7)).toBe(1);
    expect(maxObjectDepth(true)).toBe(1);
    expect(maxObjectDepth(null)).toBe(1);
  });

  it('empty containers count as depth 1', () => {
    expect(maxObjectDepth({})).toBe(1);
    expect(maxObjectDepth([])).toBe(1);
  });

  it('counts nested object levels', () => {
    expect(maxObjectDepth({ a: 1 })).toBe(1);
    expect(maxObjectDepth({ a: { b: 1 } })).toBe(2);
    expect(maxObjectDepth({ a: { b: { c: { d: { e: 1 } } } } })).toBe(5);
  });

  it('counts arrays as object containers', () => {
    expect(maxObjectDepth([[[[[1]]]]])).toBe(5);
  });

  it('picks the deepest branch among siblings', () => {
    expect(maxObjectDepth({ a: 1, b: { c: { d: 1 } } })).toBe(3);
  });
});

describe('CreateStashSchema metadata depth', () => {
  const baseFile = { filename: 'x.txt', content: 'x' };

  it('accepts flat metadata', () => {
    const parsed = CreateStashSchema.safeParse({
      files: [baseFile],
      metadata: { model: 'claude', purpose: 'review' },
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts metadata up to MAX_METADATA_DEPTH', () => {
    // Build {a: {a: {a: {a: {a: 1}}}}} = depth 5
    let nested: unknown = 1;
    for (let i = 0; i < MAX_METADATA_DEPTH - 1; i++) nested = { a: nested };
    const parsed = CreateStashSchema.safeParse({
      files: [baseFile],
      metadata: { a: nested },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects metadata deeper than MAX_METADATA_DEPTH', () => {
    let nested: unknown = 1;
    for (let i = 0; i < MAX_METADATA_DEPTH + 1; i++) nested = { a: nested };
    const parsed = CreateStashSchema.safeParse({
      files: [baseFile],
      metadata: { a: nested },
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0].message).toContain('nesting');
    }
  });

  it('rejects array metadata', () => {
    const parsed = CreateStashSchema.safeParse({
      files: [baseFile],
      metadata: [{ a: 1 }] as unknown as Record<string, unknown>,
    });
    expect(parsed.success).toBe(false);
  });
});

describe('UpdateStashSchema metadata depth', () => {
  it('rejects metadata deeper than MAX_METADATA_DEPTH on update', () => {
    let nested: unknown = 1;
    for (let i = 0; i < MAX_METADATA_DEPTH + 1; i++) nested = { a: nested };
    const parsed = UpdateStashSchema.safeParse({ metadata: { a: nested } });
    expect(parsed.success).toBe(false);
  });
});

describe('unique filenames', () => {
  const file = (filename: string) => ({ filename, content: 'x' });

  it('accepts distinct filenames', () => {
    expect(CreateStashSchema.safeParse({ files: [file('a.txt'), file('b.txt')] }).success).toBe(
      true,
    );
  });

  it('rejects duplicate filenames on create', () => {
    const parsed = CreateStashSchema.safeParse({ files: [file('a.txt'), file('a.txt')] });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0].message).toBe(DUPLICATE_FILENAME_MESSAGE);
    }
  });

  it('rejects filenames that only differ by surrounding whitespace', () => {
    expect(CreateStashSchema.safeParse({ files: [file('a.txt'), file(' a.txt ')] }).success).toBe(
      false,
    );
  });

  it('stays case-sensitive (raw lookup matches exactly)', () => {
    expect(CreateStashSchema.safeParse({ files: [file('a.txt'), file('A.txt')] }).success).toBe(
      true,
    );
  });

  it('rejects duplicate filenames on update', () => {
    expect(UpdateStashSchema.safeParse({ files: [file('a.txt'), file('a.txt')] }).success).toBe(
      false,
    );
  });

  it('leaves an omitted files array on update untouched', () => {
    expect(UpdateStashSchema.safeParse({ name: 'renamed' }).success).toBe(true);
  });

  it('hasUniqueFilenames handles the empty list', () => {
    expect(hasUniqueFilenames([])).toBe(true);
  });
});

describe('isValidFilename', () => {
  it('accepts ordinary filenames', () => {
    expect(isValidFilename('README.md')).toBe(true);
    expect(isValidFilename('docker-compose.yml')).toBe(true);
    expect(isValidFilename('Ümlaut — dash.txt')).toBe(true);
  });

  it('rejects path separators and traversal', () => {
    expect(isValidFilename('src/index.ts')).toBe(false);
    expect(isValidFilename('src\\index.ts')).toBe(false);
    expect(isValidFilename('..')).toBe(false);
    expect(isValidFilename('a..b')).toBe(false);
  });

  it('rejects C0 controls, DEL and C1 controls', () => {
    expect(isValidFilename('a\x00b')).toBe(false);
    expect(isValidFilename('a\rb')).toBe(false);
    expect(isValidFilename('a\nb')).toBe(false);
    expect(isValidFilename('a\tb')).toBe(false);
    expect(isValidFilename('a\x7fb')).toBe(false);
    expect(isValidFilename('a\x9fb')).toBe(false);
  });

  it('rejects empty and over-long names', () => {
    expect(isValidFilename('')).toBe(false);
    expect(isValidFilename('a'.repeat(1000))).toBe(false);
  });
});

describe('import file-row filename validation', () => {
  // The import route is the only path that writes filenames without going
  // through FileSchema. Both import schemas must apply the same guard, or an
  // old/hand-crafted export could seed a filename the write path forbids.
  const fileRow = (filename: string) => ({ id: 'f1', stash_id: 's1', filename });
  const versionFileRow = (filename: string) => ({ id: 'vf1', version_id: 'v1', filename });

  it('accepts ordinary filenames', () => {
    expect(ImportStashFileRowSchema.safeParse(fileRow('README.md')).success).toBe(true);
    expect(ImportStashVersionFileRowSchema.safeParse(versionFileRow('README.md')).success).toBe(
      true,
    );
  });

  it('rejects path separators and traversal in stash_files rows', () => {
    expect(ImportStashFileRowSchema.safeParse(fileRow('../../etc/passwd')).success).toBe(false);
    expect(ImportStashFileRowSchema.safeParse(fileRow('nested/file.txt')).success).toBe(false);
    expect(ImportStashFileRowSchema.safeParse(fileRow('nested\\file.txt')).success).toBe(false);
  });

  it('rejects control characters that could smuggle a response header', () => {
    // The raw-file route reflects the stored filename into Content-Disposition.
    expect(ImportStashFileRowSchema.safeParse(fileRow('a\r\nX-Injected: 1')).success).toBe(false);
    expect(ImportStashFileRowSchema.safeParse(fileRow('a\x00b')).success).toBe(false);
  });

  it('applies the same guard to stash_version_files rows', () => {
    expect(ImportStashVersionFileRowSchema.safeParse(versionFileRow('../evil')).success).toBe(
      false,
    );
    expect(
      ImportStashVersionFileRowSchema.safeParse(versionFileRow('a\r\nX-Injected: 1')).success,
    ).toBe(false);
  });

  it('still rejects an empty filename', () => {
    expect(ImportStashFileRowSchema.safeParse(fileRow('')).success).toBe(false);
    expect(ImportStashVersionFileRowSchema.safeParse(versionFileRow('')).success).toBe(false);
  });
});

describe('import row-id validation', () => {
  // The import route is the only path on which a caller-chosen id reaches the
  // stashes table, and stash.id becomes a bare git path segment in the
  // GitHub-backup tree (<pathPrefix>/<id>/stash.json). A separator or ".."
  // there escapes the operator's configured backup path prefix.
  it('accepts the UUID ids real exports carry', () => {
    expect(isValidRecordId('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe(true);
    expect(ImportStashRowSchema.safeParse({ id: crypto.randomUUID() }).success).toBe(true);
  });

  it('rejects path separators and traversal', () => {
    expect(isValidRecordId('../../../.github/workflows/evil')).toBe(false);
    expect(isValidRecordId('a/b')).toBe(false);
    expect(isValidRecordId('a\\b')).toBe(false);
    expect(isValidRecordId('..')).toBe(false);
    expect(ImportStashRowSchema.safeParse({ id: '../../evil' }).success).toBe(false);
  });

  it('rejects control characters, empty and over-long ids', () => {
    expect(isValidRecordId('a\r\nb')).toBe(false);
    expect(isValidRecordId('a\x00b')).toBe(false);
    expect(isValidRecordId('')).toBe(false);
    expect(isValidRecordId('a'.repeat(MAX_RECORD_ID_LENGTH + 1))).toBe(false);
  });

  it('applies the guard to foreign-key columns too', () => {
    expect(
      ImportStashFileRowSchema.safeParse({
        id: 'f1',
        stash_id: '../../evil',
        filename: 'README.md',
      }).success,
    ).toBe(false);
    expect(ImportStashVersionRowSchema.safeParse({ id: 'v1', stash_id: 'a/b' }).success).toBe(
      false,
    );
    expect(
      ImportStashVersionFileRowSchema.safeParse({
        id: 'vf1',
        version_id: '../v',
        filename: 'README.md',
      }).success,
    ).toBe(false);
  });
});

describe('GithubRepoNameSchema', () => {
  it('accepts real repository names and the not-yet-chosen empty string', () => {
    for (const name of ['clawstash', 'my.repo', 'my_repo', 'my-repo', 'a..b', '']) {
      expect(GithubRepoNameSchema.safeParse(name).success).toBe(true);
    }
  });

  it('rejects relative path segments that would retarget the GitHub API path', () => {
    for (const name of ['.', '..']) {
      expect(GithubRepoNameSchema.safeParse(name).success).toBe(false);
    }
  });

  it('still rejects characters outside the GitHub repo-name charset', () => {
    for (const name of ['owner/repo', 'repo?x=1', 'repo name']) {
      expect(GithubRepoNameSchema.safeParse(name).success).toBe(false);
    }
  });
});

describe('formatZodPath / formatZodError', () => {
  it('renders array indices in bracket form', () => {
    expect(formatZodPath(['files', 0, 'content'])).toBe('files[0].content');
    expect(formatZodPath(['metadata', 'a', 'b'])).toBe('metadata.a.b');
    expect(formatZodPath([])).toBe('');
  });

  it('prefixes each issue with its readable path', () => {
    const parsed = CreateStashSchema.safeParse({ files: [{ filename: '', content: 'x' }] });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(formatZodError(parsed.error)).toContain('files[0].filename');
    }
  });
});

/**
 * GHSA-mrhx-c7xc-m3w5: before Zod 4.6.6 an oversized array was validated
 * element by element and every failing element left an issue object behind, so
 * one request could make the process allocate until it ran out of memory. The
 * fixed versions check the length first — which only helps an array that HAS a
 * maximum. Both halves are pinned here: the cap on every request array, and
 * the bounded issue list.
 */
describe('oversized request arrays', () => {
  const OVERSIZED = 100_000;
  const baseFile = { filename: 'x.txt', content: 'x' };
  const junk = () => new Array<unknown>(OVERSIZED).fill(1);

  /** Every `type: "array"` node of a JSON Schema, with its path for the failure message. */
  function arrayNodes(node: unknown, path = '$'): { path: string; maxItems: unknown }[] {
    if (!node || typeof node !== 'object') return [];
    const found: { path: string; maxItems: unknown }[] = [];
    const obj = node as Record<string, unknown>;
    if (obj.type === 'array') found.push({ path, maxItems: obj.maxItems });
    for (const [k, v] of Object.entries(obj)) found.push(...arrayNodes(v, `${path}.${k}`));
    return found;
  }

  const requestSchemas: [string, z.ZodType][] = [
    ['CreateStashSchema', CreateStashSchema],
    ['UpdateStashSchema', UpdateStashSchema],
    ['CreateTokenSchema', CreateTokenSchema],
    ...TOOL_DEFS.map((t): [string, z.ZodType] => [`MCP ${t.name}`, t.schema]),
  ];

  it.each(requestSchemas)('%s caps every array it accepts', (_name, schema) => {
    const arrays = arrayNodes(z.toJSONSchema(schema, { io: 'input' }));
    for (const a of arrays) {
      expect(a.maxItems, `${a.path} has no .max()`).toEqual(expect.any(Number));
    }
  });

  it('finds the arrays it is meant to guard', () => {
    const paths = arrayNodes(z.toJSONSchema(CreateStashSchema, { io: 'input' })).map((a) => a.path);
    expect(paths).toEqual(expect.arrayContaining(['$.properties.files', '$.properties.tags']));
  });

  it.each([
    ['tags on create', CreateStashSchema, { files: [baseFile], tags: junk() }],
    ['files on create', CreateStashSchema, { files: junk() }],
    ['files on update', UpdateStashSchema, { files: junk() }],
    ['token scopes', CreateTokenSchema, { scopes: junk() }],
    [
      'tags of the MCP create_stash tool',
      getToolDef('create_stash').schema,
      { files: [baseFile], tags: junk() },
    ],
  ] as [string, z.ZodType, unknown][])(
    'rejects oversized %s with one issue, not one per element',
    (_name, schema, input) => {
      const parsed = schema.safeParse(input);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues).toHaveLength(1);
        expect(parsed.error.issues[0].code).toBe('too_big');
      }
    },
  );

  it('still folds duplicate token scopes within the cap', () => {
    const parsed = CreateTokenSchema.safeParse({
      scopes: new Array(MAX_TOKEN_SCOPES).fill('read'),
    });
    expect(parsed.success && parsed.data.scopes).toEqual(['read']);
  });
});

describe('CreateTokenSchema expiresInDays (#819)', () => {
  it('is optional: a request without it, or with null, asks for no expiry', () => {
    expect(CreateTokenSchema.parse({}).expiresInDays).toBeUndefined();
    expect(CreateTokenSchema.parse({ label: 'x', scopes: ['read'] }).expiresInDays).toBeUndefined();
    expect(CreateTokenSchema.parse({ expiresInDays: null }).expiresInDays).toBeNull();
  });

  it('accepts whole days from 1 to the maximum', () => {
    for (const days of [1, 30, 365, MAX_TOKEN_EXPIRY_DAYS]) {
      expect(CreateTokenSchema.parse({ expiresInDays: days }).expiresInDays).toBe(days);
    }
  });

  it.each([
    0,
    -1,
    0.5,
    30.5,
    MAX_TOKEN_EXPIRY_DAYS + 1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    '30',
    '2027-01-01',
    true,
    [30],
    {},
  ])('rejects %j', (value) => {
    const parsed = CreateTokenSchema.safeParse({ expiresInDays: value });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(formatZodError(parsed.error)).toMatch(/^expiresInDays: /);
    }
  });
});

describe('metadata key limit', () => {
  const keys = (n: number, seen: () => void = () => {}) =>
    new Proxy(Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i])), {
      get: (target, key) => {
        if (typeof key === 'string' && /^k\d/.test(key)) seen();
        return Reflect.get(target, key);
      },
    });
  const files = [{ filename: 'a.md', content: '' }];
  const schemas = [
    ['REST create', (metadata: unknown) => CreateStashSchema.safeParse({ files, metadata })],
    ['REST update', (metadata: unknown) => UpdateStashSchema.safeParse({ metadata })],
    [
      'MCP create_stash',
      (metadata: unknown) =>
        getToolDef('create_stash').schema.safeParse({ name: 'n', state: 's', files, metadata }),
    ],
    [
      'MCP update_stash',
      (metadata: unknown) =>
        getToolDef('update_stash').schema.safeParse({ id: 'abcdefgh', metadata }),
    ],
  ] as const;

  it.each(schemas)('%s takes as many keys as allowed', (_name, parse) => {
    expect(parse(keys(MAX_METADATA_KEYS)).error?.issues).toBeUndefined();
  });

  it.each(schemas)('%s refuses more with one issue, before reading a value', (_name, parse) => {
    const read = vi.fn();
    const parsed = parse(keys(MAX_METADATA_KEYS + 1, read));
    expect(parsed.error?.issues.map((i) => [i.path, i.message])).toEqual([
      [['metadata'], `Metadata cannot have more than ${MAX_METADATA_KEYS} keys`],
    ]);
    expect(read).not.toHaveBeenCalled();
  });
});
