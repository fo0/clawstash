/**
 * MCP Tool Definitions — Single source of truth.
 *
 * All tool names, descriptions, Zod schemas, and return type descriptions
 * are defined here ONCE. Consumed by:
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
  refineFileEncoding,
} from './validation';
import { FILE_ATTACHMENT_DESCRIPTION, FILE_ENCODING_DESCRIPTION } from './file-encoding';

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
      .describe(
        'Filename with extension (e.g. "main.py", "config.json"). Extension is used for language detection.',
      ),
    // No `.min(1)`: empty content is intentionally allowed (placeholder /
    // scaffold files). Mirror of FileSchema.content in validation.ts — keep
    // both in sync if the empty-file policy ever changes.
    content: z
      .string()
      .max(MAX_FILE_CONTENT_LENGTH, 'File content exceeds 10MB limit')
      .describe('The full file content: text, or standard base64 when encoding is "base64"'),
    language: z
      .string()
      .max(50)
      .optional()
      .describe('Programming language override (auto-detected from extension if omitted)'),
    // Same fields and the same base64 check as the REST `FileSchema`
    // (validation.ts), so the two write paths cannot drift (#802).
    attachment: z.boolean().optional().describe(FILE_ATTACHMENT_DESCRIPTION),
    encoding: FileEncodingSchema.optional().describe(FILE_ENCODING_DESCRIPTION),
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
    name: 'create_stash',
    scope: 'write',
    description: `Create a new stash with one or more files.

Returns a confirmation with the stash ID and file list (no echoed content, to save tokens).
Use read_stash or read_stash_file afterwards if you need to verify stored content.

Tips:
- Set a descriptive 'name' and 'description' so the stash is easy to find later via search.
- Use tags for categorization (e.g. ["python", "config", "project-x"]).
- Use metadata for structured key-value data (e.g. {"model": "claude", "purpose": "backup"}).
- Language is auto-detected from file extension if omitted.
- Binary files (images, PDFs, archives): send the bytes as base64 with encoding "base64" — they are stored as attachments (downloadable, never rendered). Set attachment=true on a text file to keep it from being rendered.`,
    schema: z.object({
      name: z
        .string()
        .max(MAX_NAME_LENGTH)
        .optional()
        .describe('Short name/title for the stash (used in listings and search)'),
      description: z
        .string()
        .max(MAX_DESCRIPTION_LENGTH)
        .optional()
        .describe('Longer description explaining the stash content and purpose (searchable)'),
      files: z
        .array(FileInputSchema)
        .min(1)
        .max(MAX_FILES)
        // Mirror of the REST `files` refinement in validation.ts — duplicate
        // filenames make raw-file lookup ambiguous, so both surfaces reject them.
        .refine(hasUniqueFilenames, DUPLICATE_FILENAME_MESSAGE)
        .describe('One or more files to store. Each file needs a filename and content.'),
      tags: McpTagsSchema.optional().describe(
        'Tags for categorization and filtering. Use list_tags to see existing tags.',
      ),
      metadata: McpMetadataSchema.optional().describe(
        'Arbitrary key-value metadata (e.g. {"model": "claude", "agent_id": "abc", "purpose": "code review"})',
      ),
    }),
    returns:
      '{ id, name, description, tags, archived, metadata, total_size, files: [{ filename, language, size, attachment, encoding, updated_at }], version, created_at }',
  },
  {
    name: 'read_stash',
    scope: 'read',
    description: `Retrieve a stash by ID. Returns stash metadata, tags, and a file list with sizes.

By default, file content is NOT included to save tokens. The response includes:
- Stash metadata (name, description, tags, metadata)
- total_size: sum of all file sizes (characters for text, decoded bytes for base64 files; use this to decide if include_content=true is feasible)
- files: list with filename, language, size, attachment, encoding and updated_at (last change of that file) per file

To get file content:
- For specific files: use read_stash_file (recommended, most token-efficient).
- For all files at once: set include_content=true (only recommended when total_size is small, e.g. < 10000 characters). Binary files (encoding "base64") are listed without content even then — read them with read_stash_file.`,
    schema: z.object({
      id: z.string().describe('The stash ID (UUID format)'),
      include_content: z
        .boolean()
        .optional()
        .describe(
          'If true, includes full file content in response. Default: false (returns file list with sizes only). Use read_stash_file for selective access.',
        ),
    }),
    returns:
      '{ id, name, description, tags, archived, metadata, version, created_at, updated_at, total_size, files: [{ filename, language, size, attachment, encoding, updated_at, content? }] }',
  },
  {
    name: 'read_stash_file',
    scope: 'read',
    description: `Read the content of a specific file within a stash. This is the most token-efficient way to access file content.

Use read_stash first (without include_content) to see the file list, then use this tool to read only the files you need.

Returns the file content along with filename, language, size, attachment, encoding and updated_at. When encoding is "base64" the content is the standard base64 of the file's bytes — decode it before use.`,
    schema: z.object({
      id: z.string().describe('The stash ID (UUID format)'),
      filename: z
        .string()
        .describe(
          'Exact filename to read (as shown in the file list from read_stash or list_stashes)',
        ),
    }),
    returns: '{ filename, language, size, attachment, encoding, updated_at, content }',
  },
  {
    name: 'list_stashes',
    scope: 'read',
    description: `List stashes with optional filtering. Returns summaries only (name, description, tags, version, archive flag, file names with sizes) — no file content or metadata.

Ordered by last update, newest first. Results are paginated (default: 50 per page, maximum 1000). Use the 'total' field in the response to determine if more pages are available.

To get full details for a specific stash, use read_stash with its ID.
To read file content, use read_stash_file.
To search by text content, use search_stashes (this tool's 'search' parameter routes to the same ranked full-text search).

File sizes (characters for text, decoded bytes for base64 files) are included to help estimate content volume before reading.`,
    schema: z.object({
      search: z
        .string()
        .optional()
        .describe(
          'Filter by name, description, filename, or file content (case-insensitive partial match)',
        ),
      tag: z
        .string()
        .optional()
        .describe('Filter by tag (exact match). Use list_tags to see available tags.'),
      archived: z
        .boolean()
        .optional()
        .describe(
          'Filter by archive status. true = only archived, false = only active (non-archived). Omit to show all.',
        ),
      page: z.number().optional().describe('Page number for pagination (default: 1)'),
      limit: z
        .number()
        .optional()
        .describe('Results per page (default: 50, hard maximum: 1000; larger values are clamped)'),
    }),
    returns: '{ stashes: StashListItem[], total: number }',
  },
  {
    name: 'update_stash',
    scope: 'write',
    description: `Update an existing stash. Only fields you provide will be changed — omitted fields remain unchanged.

Returns a confirmation with updated metadata (no echoed file content, to save tokens).
Use read_stash or read_stash_file afterwards if you need to verify changes.

Important:
- 'files' replaces ALL existing files (not a partial update). Include all files you want to keep.
- A file sent unchanged (same filename, content, language, attachment, encoding) keeps its per-file updated_at; changed and new files get the current time.
- 'tags' replaces the entire tag list.
- 'metadata' replaces the entire metadata object.
- To update only name/description, omit files/tags/metadata.`,
    schema: z.object({
      id: z.string().describe('The stash ID to update'),
      // Same caps as create_stash and the REST `UpdateStashSchema`. Without
      // them this tool was the one write path with no bound on name /
      // description size, so an MCP caller could persist an arbitrarily large
      // value that every other surface rejects (and that then flows into
      // listings, FTS indexing, exports and the GitHub backup).
      name: z.string().max(MAX_NAME_LENGTH).optional().describe('New name/title'),
      description: z.string().max(MAX_DESCRIPTION_LENGTH).optional().describe('New description'),
      files: z
        .array(FileInputSchema)
        .max(MAX_FILES)
        .refine(hasUniqueFilenames, DUPLICATE_FILENAME_MESSAGE)
        .optional()
        .describe(
          'Replacement files — replaces ALL existing files. Omit to keep current files unchanged.',
        ),
      tags: McpTagsSchema.optional().describe(
        'New tags — replaces entire tag list. Omit to keep current tags.',
      ),
      metadata: McpMetadataSchema.optional().describe(
        'New metadata — replaces entire metadata object. Omit to keep current metadata.',
      ),
    }),
    returns:
      '{ id, name, description, tags, archived, metadata, total_size, files: [{ filename, language, size, attachment, encoding, updated_at }], version, updated_at }',
  },
  {
    name: 'delete_stash',
    scope: 'write',
    description: `Permanently delete a stash and all its files. This action cannot be undone.`,
    schema: z.object({
      id: z.string().describe('The stash ID to delete'),
    }),
    returns: 'Success message string',
  },
  {
    name: 'archive_stash',
    scope: 'write',
    description: `Archive or unarchive a stash. Archived stashes stay readable by ID and are hidden from the web GUI's default listing; over MCP and REST they are still returned by list_stashes / search_stashes unless you pass archived=false (list_tags excludes them by default).

Use this to declutter without deleting stashes permanently:
- archived=false on list_stashes / search_stashes → only active stashes
- archived=true → only archived stashes
- read_stash by ID works regardless of the flag`,
    schema: z.object({
      id: z.string().describe('The stash ID to archive or unarchive'),
      archived: z.boolean().describe('true to archive, false to unarchive (restore to active)'),
    }),
    returns: '{ id, name, archived, updated_at } — confirmation with new archive status',
  },
  {
    name: 'search_stashes',
    scope: 'read',
    description: `Full-text search across stash names, descriptions, tags, filenames, and file content (text files only — base64 file content is not indexed, their filenames are). Uses FTS5 with BM25 relevance ranking — results are sorted by best match, not recency.

This is the best tool for finding stashes when you don't know the ID.

Search features:
- Multi-word: "python config" finds stashes containing both words (AND logic).
- Stemming: "running" also matches "run", "runs", "runner" (Porter stemmer).
- Prefix matching: partial words match automatically (e.g. "pyth" matches "python").
- Punctuation inside a word: host names, IP addresses, versions and file names match as one phrase (e.g. "ai.example.com", "docker-compose.yml").
- Ranked results: most relevant stashes appear first (BM25 scoring).

Each result includes a relevance score and match snippets (with **highlighted** terms) showing where and why the stash matched. Use these to decide which stashes to read in detail.
Use read_stash to get full stash metadata, or read_stash_file to read specific file content.`,
    schema: z.object({
      query: z
        .string()
        .describe(
          'Search text — multiple words are AND-combined. Supports stemming and prefix matching.',
        ),
      tag: z
        .string()
        .optional()
        .describe(
          'Additionally filter results by tag (exact match). Combine with query for precise results.',
        ),
      archived: z
        .boolean()
        .optional()
        .describe(
          'Filter by archive status. true = only archived, false = only active. Omit to search all.',
        ),
      limit: z
        .number()
        .optional()
        .describe('Results per page (default: 20, hard maximum: 1000; larger values are clamped)'),
      page: z.number().optional().describe('Page number for pagination (default: 1)'),
    }),
    returns:
      '{ stashes: SearchStashItem[], total: number, query: string } — each stash is a StashListItem plus relevance score and match snippets',
  },
  {
    name: 'list_tags',
    scope: 'read',
    description: `List all tags that are currently in use, with the number of stashes using each tag. Useful for discovering available categories before filtering with list_stashes.`,
    schema: z.object({}),
    returns: '[{ tag: string, count: number }]',
  },
  {
    name: 'get_tag_graph',
    scope: 'read',
    description: `Get the tag relationship graph: tags as nodes (with usage counts) and co-occurrence edges (tags that appear together on the same stash).

Returns:
- nodes: array of {tag, count} — each tag and how many stashes use it, sorted by count descending.
- edges: array of {source, target, weight} — pairs of tags that co-occur, with weight = number of stashes sharing both tags, sorted by weight descending.
- stash_count: total number of stashes analyzed.
- filter: present when tag parameter was used, shows the applied focus tag and depth.

Incremental exploration strategy for large graphs:
1. Call with no params first to get a high-level overview (or use min_count/limit to reduce).
2. Pick an interesting tag and call with tag="..." depth=1 to see its direct neighbors.
3. Increase depth=2 or depth=3 to explore deeper into that cluster.
4. Use min_weight to filter out weak connections and focus on strong relationships.
5. Use list_stashes(tag=...) to read actual stash content once you've identified relevant tags.`,
    schema: z.object({
      tag: z
        .string()
        .optional()
        .describe(
          'Focus tag: only return this tag and its neighbors within the specified depth. Omit for the full graph.',
        ),
      depth: z
        .number()
        .optional()
        .describe(
          'Traversal depth from the focus tag (default: 1, max: 5). Depth 1 = direct neighbors, 2 = neighbors of neighbors, etc. Only used with tag parameter.',
        ),
      min_weight: z
        .number()
        .optional()
        .describe(
          'Minimum edge weight (co-occurrence count) to include. Filters out weak connections.',
        ),
      min_count: z
        .number()
        .optional()
        .describe('Minimum tag usage count to include nodes. Filters out rarely-used tags.'),
      limit: z
        .number()
        .optional()
        .describe(
          'Maximum number of tag nodes to return (sorted by count descending). Useful for getting only the most-used tags.',
        ),
    }),
    returns:
      '{ nodes: [{ tag, count }], edges: [{ source, target, weight }], stash_count, filter? }',
  },
  {
    name: 'get_stats',
    scope: 'read',
    description: `Get storage statistics: total stashes, total files, total content size in bytes, and top programming languages. Useful for getting an overview of what's stored.`,
    schema: z.object({}),
    returns:
      '{ totalStashes: number, totalFiles: number, totalBytes: number, topLanguages: [{ language: string, count: number }] }',
  },
  {
    name: 'get_rest_api_spec',
    scope: 'none',
    description: `Get the full OpenAPI 3.0 specification for the ClawStash REST API.

Returns the complete API schema as JSON, including all endpoints, request/response schemas, and authentication details.
Use this to understand the REST API capabilities and integrate programmatically.`,
    schema: z.object({}),
    returns: 'OpenAPI 3.0 JSON specification object',
  },
  {
    name: 'get_mcp_spec',
    scope: 'none',
    description: `Get the full MCP (Model Context Protocol) specification for ClawStash.

Returns a comprehensive markdown document with all tool definitions, input schemas, return types, data types, connection details, and token-efficient usage patterns.
Use this to understand all available MCP tools and how to use them optimally.`,
    schema: z.object({}),
    returns: 'Markdown text with full MCP specification',
  },
  {
    name: 'refresh_tools',
    scope: 'none',
    description: `Tool update — returns the current MCP tool specification so you can refresh your knowledge.

Call it when a tool call fails with an unknown tool or unexpected argument, or right after the instance was upgraded (check_version) — not routinely: the response is the full specification and costs accordingly.
This is the MCP-side equivalent of the REST onboarding endpoint (GET /api/mcp-onboarding) — use that for initial onboarding before connecting via MCP.

The response includes:
- Current tool reference with input schemas and return types
- Data type definitions
- Token-efficient usage patterns
- Connection and authentication details`,
    schema: z.object({}),
    returns: 'Markdown text with current MCP tool specification',
  },
  {
    name: 'check_version',
    scope: 'read',
    description: `Check the current ClawStash version and whether a newer version is available on GitHub.

Returns the running build version (date-based, e.g. "v20260215-1628"), commit SHA, and build date. Compares against the latest commit on the GitHub main branch to detect available updates.

When update_available is true, 'upgrade' carries ready-to-run instructions (Docker Compose and plain Node) plus a compare URL listing the commits between the running build and main. Report both to the user and let them decide — never upgrade an instance on your own.

Useful for automated upgrade checks and monitoring. The GitHub check is cached for 1 hour.`,
    schema: z.object({}),
    returns:
      '{ current: { version, commit_sha, build_date, branch }, latest: { commit_sha, commit_date, commit_message } | null, update_available, upgrade: { image, instructions, compare_url | null, changelog_url }, github_url, checked_at }',
  },
  {
    name: 'get_server_info',
    scope: 'none',
    description: `Orient yourself — call this once at the start of a session.

Returns, in one round-trip, everything you need before touching stash data:
- your token's scopes and, derived from them, which tools you can call and which need a higher scope
- the size limits the server enforces (name, description, tags, metadata, files, paging, version history)
- every endpoint of this instance (MCP, REST base, OpenAPI, specs, SKILL.md, health, version)
- the running build version (only when your token has the read scope)
- suggested next steps

Needs no scope beyond the mcp transport gate. Cheap: no stash data is read.`,
    schema: z.object({}),
    returns:
      '{ server: { name, version | null }, transport, base_url, endpoints, auth: { scopes, tools: { callable, requires_scope: [{ tool, scope }] } }, limits, tool_count, next_steps: string[] }',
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
