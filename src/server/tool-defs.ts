/**
 * MCP Tool Definitions — Single source of truth.
 *
 * All tool names, descriptions, Zod schemas, and return type descriptions
 * are defined here ONCE. Names, descriptions and schemas are loaded into every
 * session of every agent (`tools/list`), so each word there has to earn its
 * place; `returns` is only in the MCP spec. Consumed by:
 * - server/mcp-server.ts  → server.tool() registration (Zod schemas + descriptions)
 * - server/mcp-spec.ts    → MCP spec generation (Zod → JSON Schema via z.toJSONSchema)
 * - /api/mcp-tools        → Frontend tool list endpoint
 */
import { z } from 'zod';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_FILE_CONTENT_LENGTH,
  MAX_FILENAME_LENGTH,
  MAX_FILES,
  MAX_METADATA_DEPTH,
  MAX_METADATA_KEYS,
  MAX_NAME_LENGTH,
  MAX_TAG_LENGTH,
  MAX_TAGS,
  maxObjectDepth,
  hasUniqueFilenames,
  isValidFilename,
  DUPLICATE_FILENAME_MESSAGE,
  FileEncodingSchema,
  LinksSchema,
  refineFileEncoding,
  StateSchema,
} from './validation';

// ---------------------------------------------------------------------------
// Shared sub-schemas — size limits are imported from src/server/validation.ts
// (single source of truth) so REST and MCP cannot drift on payload limits.
// ---------------------------------------------------------------------------

export const FileInputSchema = z
  .object({
    // Uses the SHARED `isValidFilename` guard rather than an inline check so the
    // MCP write path cannot drift from the REST one (`FileSchema` in
    // validation.ts) or from the read-side raw-file route. The previous inline
    // predicate only rejected `/`, `\`, `..` and NUL, so an MCP caller could
    // store a filename containing other C0/C1 control characters (CR/LF, ESC, …)
    // that every other surface rejects. Those bytes are reflected into the
    // `Content-Disposition` header by the raw-file route and into git paths by
    // the GitHub backup, so keeping the guards symmetric closes the drift at the
    // one boundary that was still permissive.
    filename: z
      .string()
      .min(1)
      .max(MAX_FILENAME_LENGTH)
      .refine(isValidFilename, 'Filename contains invalid characters')
      .describe('With extension, e.g. "plan.md"; it sets the language'),
    // No `.min(1)`: empty content is intentionally allowed (placeholder /
    // scaffold files). Mirror of FileSchema.content in validation.ts — keep
    // both in sync if the empty-file policy ever changes.
    content: z
      .string()
      .max(MAX_FILE_CONTENT_LENGTH, 'File content exceeds 10MB limit')
      .describe('Text, or base64 with encoding "base64"'),
    language: z.string().max(50).optional().describe('Overrides the extension'),
    // Same fields and the same base64 check as the REST `FileSchema`
    // (validation.ts), so the two write paths cannot drift (#802).
    attachment: z
      .boolean()
      .optional()
      .describe('Download only, never rendered; always so for base64'),
    encoding: FileEncodingSchema.optional().describe('Default utf8; base64 for binary files'),
  })
  .superRefine(refineFileEncoding);

// Reject empty-string tags so MCP callers cannot silently push blank pills
// (mirrors the REST `TagsSchema` constraint in src/server/validation.ts).
const McpTagsSchema = z.array(z.string().min(1).max(MAX_TAG_LENGTH)).max(MAX_TAGS);
// Reject arrays explicitly — `safeParseMetadata` discards them on read.
// `z.record` refuses arrays itself; the refinement keeps the rule explicit.
// Depth cap mirrors the REST `MetadataSchema` (see validation.ts). Both
// surfaces must agree, otherwise MCP and REST would diverge on payload
// shape and clients could route deeply-nested metadata through whichever
// boundary is more permissive. Closes BACKLOG #27.
const McpMetadataSchema = z
  .record(z.string(), z.unknown())
  .refine((val) => !Array.isArray(val), {
    message: 'Metadata must be an object, not an array',
  })
  .refine((val) => Object.keys(val).length <= MAX_METADATA_KEYS, {
    message: `Metadata cannot have more than ${MAX_METADATA_KEYS} keys`,
  })
  .refine((val) => maxObjectDepth(val) <= MAX_METADATA_DEPTH, {
    message: `Metadata nesting cannot exceed ${MAX_METADATA_DEPTH} levels`,
  });

/** The one wording for every tool that takes a stash ID (resolved in mcp-server.ts). */
const StashIdSchema = z.string().describe('Full or short ID (8+ characters)');

const STATE_TEXT =
  'What is true now: one sentence with the value that matters ("Runs 2.11.9 on node-1 since 23 Dec"), in the language of the stash. Not a summary.';
const LINKS_TEXT =
  'Links to other stashes; replaces the whole set. part_of: hangs on it; see: related; replaces: that one is outdated.';

const TagFilterSchema = z.string().optional().describe('Exact tag');
const ArchivedFilterSchema = z
  .boolean()
  .optional()
  .describe('true: only archived, false: only active; omit for all');
const PageSchema = z.number().optional();

// ---------------------------------------------------------------------------
// Tool definition type
// ---------------------------------------------------------------------------

/**
 * Authorization a tool call requires, on top of the `mcp` transport gate.
 *
 * The `mcp` scope only says "this token may speak MCP" — it is a transport
 * gate, not a capability grant. Every tool therefore declares what it
 * actually needs, and `mcp-server.ts` enforces it on each `tools/call`:
 *
 * - `'read'`  — reads stash data (mirrors the `read` scope on the REST twin)
 * - `'write'` — creates, mutates or deletes stash data
 * - `'none'`  — self-description only (server specs); touches no stash data,
 *   and the REST twins (`/api/openapi`, `/api/mcp-spec`,
 *   `/api/mcp-onboarding`) are unauthenticated as well
 *
 * The scope ladder from `server/auth.ts` applies: `admin` implies everything,
 * `write` implies `read`.
 */
export type ToolScope = 'read' | 'write' | 'none';

export interface ToolDef<T extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  /** Scope required to CALL this tool. Enforced centrally in mcp-server.ts. */
  scope: ToolScope;
  schema: z.ZodObject<T>;
  returns: string;
}

// ---------------------------------------------------------------------------
// All tool definitions
// ---------------------------------------------------------------------------

export const TOOL_DEFS = [
  {
    name: 'get_overview',
    scope: 'read',
    description: `The store at a glance. Best first call of a session.

The main stashes with how each one stands (state: written by an agent; about: first sentence of the page) and the names that hang on them (with), the stashes on their own (alone), what changed with old and new values, the most used tags.`,
    schema: z.object({
      since: z
        .string()
        .optional()
        .describe('Changes after this ISO date; default: since the owner last looked'),
    }),
    returns:
      '{ total, ended?, note?, main?: [{ id, name, state? | about?, with?: string[] }], alone?: string[], since, changed_total?, changed?: [{ id, name, new? | changed?: ["Caddy 2.11.7 → 2.11.9"], more?, line? | file?, removed?: string[] }], tags?: { [tag]: count } } — with, alone and the names in changed are short names (search finds them), "+3" counts the rest; ended: archived, replaced or named so; note: the index is still being built, main and alone are missing',
  },
  {
    name: 'search_stashes',
    scope: 'read',
    description: `Ranked full-text search over names, descriptions, tags, file names and text, best match first. The way to find a stash or a fact.

- All words must match; if no stash holds them all, a note says so and the hits hold at least one. Word forms and beginnings match; host names, addresses and versions match whole.
- rows: table rows about the thing you asked for, newest first, with their place. Often the answer.
- places: matching lines as file:line with their heading. Read on with read_stash_file (section or lines).
- ended: archived, replaced or named so; prefer the others.`,
    schema: z.object({
      query: z.string(),
      tag: TagFilterSchema,
      archived: ArchivedFilterSchema,
      limit: z.number().optional().describe('Default 20'),
      page: PageSchema,
    }),
    returns:
      '{ total, note?, rows?: [{ row: "Caddy · Host: node-1 · Version: 2.11.9", in, id, line: "file:line", ended?, updated }], stashes: [{ id, name, state? | description?, archived?, ended?, updated, places?: [{ line: "file:line", heading?, text }], files?, snippet? }] } — rows only on page 1; the first 5 hits are whole, the others id, name and flags; files (first 5, then file_count) and snippet where there are no places',
  },
  {
    name: 'list_stashes',
    scope: 'read',
    description: `List stashes, last updated first: ID, name, state or description, tags, date, file names. To find something, search_stashes is better.

With since: only stashes with a file changed after that date, newest change first, each with its changed values ("Caddy 2.11.7 → 2.11.9") or new.`,
    schema: z.object({
      since: z.string().optional().describe('ISO date, or "seen" for when the owner last looked'),
      tag: TagFilterSchema,
      archived: ArchivedFilterSchema,
      search: z.string().optional().describe('Same as search_stashes'),
      page: PageSchema,
      limit: z.number().optional().describe('Default 50, at most 1000 (200 with since)'),
    }),
    returns:
      '{ total, stashes: [{ id, name?, state? | description?, archived?, ended?, tags?, updated, files, file_count? }] } — files: the first 5. With since: { since, total, stashes: [{ id, name?, state?, description?, archived?, ended?, new? | changed?: string[], more?, line? | file?, removed?: string[], updated }] }, line: place of the first change (file: one without lines); removed: files that are gone. With search the answer of search_stashes, where since marks the hits and does not filter',
  },
  {
    name: 'read_stash',
    scope: 'read',
    description: `One stash without its text: name, state, description, tags, metadata, links, what belongs to it and why (belongs: the main stash it hangs on; related), and its files with sizes.

Then read what you need with read_stash_file. include_content=true gives all text files at once: only when total_size is small (under 10000 characters).`,
    schema: z.object({
      id: StashIdSchema,
      include_content: z.boolean().optional(),
    }),
    returns:
      '{ id, name?, state?, description?, tags?, archived?, backup_enabled?, metadata?, version, created_at, updated_at, total_size, links?: [{ to, as, name }], belongs?: { id, name, why }, related?: [{ id, name, why }], note?, files: [{ filename, language?, size, attachment?, encoding?, updated_at, content? }] } — an absent field is empty or at its default (archived false, backup_enabled true, attachment false, encoding "utf8"); sizes are characters for text, bytes for base64; state is metadata.state; related: at most 5, without those in links and belongs; note: the index is still being built, belongs and related may be incomplete',
  },
  {
    name: 'read_stash_file',
    scope: 'read',
    description: `Read one file, or only a part of it: prefer a section or a line range to a whole long file.`,
    schema: z.object({
      id: StashIdSchema,
      filename: z.string(),
      section: z
        .string()
        .optional()
        .describe('Heading in a Markdown file, as search names it; includes what is below it'),
      lines: z.string().optional().describe('Range, e.g. "24-60"'),
    }),
    returns:
      '{ filename, language?, size, attachment?, encoding?, updated_at, content } — content is base64 when encoding says so. With section or lines: { filename, lines: "24-60", total_lines, also?: number[], content }, also: lines of further headings with the same text',
  },
  {
    name: 'create_stash',
    scope: 'write',
    description: `Store a new stash. Search first: extending a stash beats a second one on the same topic.

- One topic per stash. Put what changes (versions, addresses, limits) into a table whose first column is the thing: search answers from its rows.
- The answer gives the full ID, related stashes, and check: stashes that may still say an older version than you just wrote. check is a hint and sometimes wrong; look before you change anything.`,
    schema: z.object({
      name: z
        .string()
        .max(MAX_NAME_LENGTH)
        .optional()
        .describe('Short and specific, as a person would title it'),
      description: z
        .string()
        .max(MAX_DESCRIPTION_LENGTH)
        .optional()
        .describe('1-3 sentences: what is inside and when to read it'),
      state: StateSchema.optional().describe(STATE_TEXT),
      files: z
        .array(FileInputSchema)
        .min(1)
        .max(MAX_FILES)
        // Mirror of the REST `files` refinement in validation.ts — duplicate
        // filenames make raw-file lookup ambiguous, so both surfaces reject them.
        .refine(hasUniqueFilenames, DUPLICATE_FILENAME_MESSAGE),
      tags: McpTagsSchema.optional().describe('2-6; reuse existing ones (list_tags)'),
      links: LinksSchema.optional().describe(LINKS_TEXT),
      metadata: McpMetadataSchema.optional().describe(
        'Structured facts, e.g. {"project": "auth-service"}',
      ),
    }),
    returns:
      '{ id, version, name?, files: string[], related?: [{ id, name, why }], check?: [{ id, name, says: "Caddy 2.11.7", line: "file:line" }], check_hint? } — the full ID; related and check: at most 5',
  },
  {
    name: 'update_stash',
    scope: 'write',
    description: `Change a stash; fields you leave out stay.

- files, tags, metadata and links each replace the whole set: read first, send everything you want to keep. A file sent unchanged keeps its date. The state stays when metadata comes without one.
- After changing facts, write state anew. state and links alone make no new version.
- Answers like create_stash; check is a hint, not a finding.`,
    schema: z.object({
      id: StashIdSchema,
      // Same caps as create_stash and the REST `UpdateStashSchema`. Without
      // them this tool was the one write path with no bound on name /
      // description size, so an MCP caller could persist an arbitrarily large
      // value that every other surface rejects (and that then flows into
      // listings, FTS indexing, exports and the GitHub backup).
      name: z.string().max(MAX_NAME_LENGTH).optional(),
      description: z.string().max(MAX_DESCRIPTION_LENGTH).optional(),
      state: StateSchema.optional().describe(`${STATE_TEXT} "" removes it.`),
      files: z
        .array(FileInputSchema)
        .max(MAX_FILES)
        .refine(hasUniqueFilenames, DUPLICATE_FILENAME_MESSAGE)
        .optional()
        .describe('Replaces ALL files'),
      tags: McpTagsSchema.optional().describe('Replaces all tags'),
      links: LinksSchema.optional().describe(`${LINKS_TEXT} read_stash shows the present set.`),
      metadata: McpMetadataSchema.optional().describe('Replaces the whole object'),
    }),
    returns:
      'As create_stash with the new version, related at most 3. For state or links alone: { id, version, name?, saved: true | unchanged: true, related? } — related after links',
  },
  {
    name: 'archive_stash',
    scope: 'write',
    description: `Archive a stash, or bring it back. It stays readable and counts as ended; the web GUI hides it, list_stashes and search_stashes return it unless archived=false.`,
    schema: z.object({
      id: StashIdSchema,
      archived: z.boolean().describe('false brings it back'),
    }),
    returns: '{ id, name?, archived } — confirmation with new archive status',
  },
  {
    name: 'delete_stash',
    scope: 'write',
    description: `Delete a stash with all its files, for good. When unsure, archive_stash.`,
    schema: z.object({
      id: StashIdSchema,
    }),
    returns: 'Success message string with the name and full ID of the deleted stash',
  },
  {
    name: 'list_tags',
    scope: 'read',
    description: `All tags in use with their number of stashes. Look here before you invent one.`,
    schema: z.object({}),
    returns: '[{ tag: string, count: number }]',
  },
  {
    name: 'get_tag_graph',
    scope: 'read',
    description: `Which tags occur together. Rarely useful and large without tag or limit: start with get_overview; read_stash names what belongs together.`,
    schema: z.object({
      tag: z.string().optional().describe('Only this tag and its neighbours'),
      depth: z.number().optional().describe('Steps from tag: default 1, at most 5'),
      min_weight: z.number().optional().describe('Fewest shared stashes per pair'),
      min_count: z.number().optional().describe('Fewest stashes per tag'),
      limit: z.number().optional().describe('Most tags'),
    }),
    returns:
      '{ nodes: [{ tag, count }], edges: [{ source, target, weight }], stash_count, filter? } — weight: number of stashes with both tags; most used first',
  },
  {
    name: 'get_stats',
    scope: 'read',
    description: `Number of stashes and files, bytes, top languages.`,
    schema: z.object({}),
    returns:
      '{ totalStashes: number, totalFiles: number, totalBytes: number, topLanguages: [{ language: string, count: number }] }',
  },
  {
    name: 'get_server_info',
    scope: 'none',
    description: `Your scopes, the tools you may call, size limits, endpoints of this instance, version. For when a call is refused or you need a limit.`,
    schema: z.object({}),
    returns:
      '{ server: { name, version | null }, transport, base_url, endpoints, auth: { scopes, tools: { callable, requires_scope: [{ tool, scope }] } }, limits, tool_count, next_steps: string[] }',
  },
  {
    name: 'check_version',
    scope: 'read',
    description: `Whether a newer ClawStash is out (checked at most once an hour). upgrade holds the steps and a compare link: report them to the user, never upgrade on your own.`,
    schema: z.object({}),
    returns:
      '{ current: { version, commit_sha, build_date, branch }, latest: { commit_sha, commit_date, commit_message } | null, update_available, upgrade: { image, instructions, compare_url | null, changelog_url }, github_url, checked_at }',
  },
  {
    name: 'refresh_tools',
    scope: 'none',
    description: `The current tool specification, long. Only after a call failed with an unknown tool or argument, or after an upgrade.`,
    schema: z.object({}),
    returns: 'Markdown text with current MCP tool specification',
  },
  {
    name: 'get_mcp_spec',
    scope: 'none',
    description: `The full MCP specification with return types and data types, long.`,
    schema: z.object({}),
    returns: 'Markdown text with full MCP specification',
  },
  {
    name: 'get_rest_api_spec',
    scope: 'none',
    description: `The OpenAPI specification of the REST API, long. Only to call it from code.`,
    schema: z.object({}),
    returns: 'OpenAPI 3.0 JSON specification object',
  },
] satisfies ToolDef[];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Tool names as a union type. */
export type ToolName = (typeof TOOL_DEFS)[number]['name'];

/** Get a specific tool definition by name. Throws if the name is not a valid tool. */
export function getToolDef(name: ToolName): ToolDef {
  const def = TOOL_DEFS.find((t) => t.name === name);
  if (!def) throw new Error(`Unknown tool: ${name}`);
  return def;
}

/** Get a summary list of all tools (name + first line of description) for the /api/mcp-tools endpoint. */
export function getToolSummaries(): Array<{ name: string; description: string }> {
  return TOOL_DEFS.map((t) => ({
    name: t.name,
    description: t.description.split('\n')[0],
  }));
}
