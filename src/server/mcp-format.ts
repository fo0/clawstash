/**
 * What the MCP tools answer.
 *
 * Every answer lands in an agent's context window, so it is written without
 * indentation and says only what carries information: no empty field, no field
 * at its default, no echo of what the agent just sent. `files` is the
 * exception and always there, so a client can walk it unchecked. The REST API
 * keeps its full objects; only this transport is short.
 *
 * User data is never touched on the way: file content and metadata go out as
 * stored, including empty content and `null` or `false` inside metadata (an
 * agent reads metadata to send it back whole).
 *
 * Pure functions, no database access: `mcp-tools.ts` looks up; this module,
 * `mcp-format-lists.ts` and `mcp-format-knowledge.ts` format.
 */
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Stash, StashFile, StashFileInfo, StashMeta } from './db-types';
import { toFileInfo } from './file-encoding';
import type { FilePart } from './mcp-file-part';

export type Fields = Record<string, unknown>;

/** Full stash ID to the form shown in lists (`ClawStashDB.shortStashIds`). */
export type ShortIds = ReadonlyMap<string, string>;

// ---------------------------------------------------------------------------
// Envelope: the only ways a tool answers
// ---------------------------------------------------------------------------

export function textResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] };
}

export function jsonResult(value: unknown): CallToolResult {
  return textResult(JSON.stringify(value));
}

/**
 * A failed call. `isError` is what tells the client so: without it the MCP
 * spec says the call succeeded, and an agent treats `Error: ...` as an answer.
 */
export function errorResult(message: string): CallToolResult {
  return { ...textResult(`Error: ${message}`), isError: true };
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

/** Drops `null`, `undefined`, `''`, `[]` and `{}`, on the top level only. */
export function dropEmpty(fields: Fields): Fields {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => {
      if (value === null || value === undefined || value === '') return false;
      return typeof value !== 'object' || Object.keys(value).length > 0;
    }),
  );
}

/** Longest input of a caller repeated in an error: an ID, and most file names. */
const MAX_QUOTED = 100;

/** Input of a caller in an error text, which must not grow with it. */
export function quoteInput(input: string): string {
  return `"${input.length > MAX_QUOTED ? `${input.slice(0, MAX_QUOTED - 1)}…` : input}"`;
}

/** One line of at most `max` characters, cut between words where possible. */
export function shorten(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  // A cut right before a space ends on a whole word already.
  const space = line[max - 1] === ' ' ? cut.length : cut.lastIndexOf(' ');
  // One long word (a URL, a language without spaces) is cut inside instead.
  const kept = space > max / 2 ? cut.slice(0, space) : cut.replace(/[\uD800-\uDBFF]$/, '');
  return `${kept.trimEnd()}…`;
}

/** File metadata without the defaults (`attachment: false`, `encoding: "utf8"`). */
function fileFields(file: StashFileInfo): Fields {
  return dropEmpty({
    filename: file.filename,
    language: file.language,
    size: file.size,
    attachment: file.attachment || undefined,
    encoding: file.encoding === 'utf8' ? undefined : file.encoding,
    updated_at: file.updated_at,
  });
}

// ---------------------------------------------------------------------------
// One stash
// ---------------------------------------------------------------------------

/**
 * `read_stash`; `context` is what `contextFields` gives. A stash with file content (`include_content`) yields the
 * content of its text files; base64 bytes stay out of this bulk read (#802):
 * they are no use as text and can dwarf every other file. `formatFile`
 * returns them.
 */
export function formatStash(stash: Stash | StashMeta, context: Fields = {}): Fields {
  const files = stash.files.map((f) =>
    'content' in f
      ? {
          ...fileFields(toFileInfo(f)),
          ...(f.encoding === 'base64' ? {} : { content: f.content }),
        }
      : fileFields(f),
  );
  return {
    ...dropEmpty({
      id: stash.id,
      name: stash.name,
      state: stash.state,
      description: stash.description,
      tags: stash.tags,
      archived: stash.archived || undefined,
      backup_enabled: stash.backup_enabled ? undefined : false,
      metadata: stash.metadata,
      version: stash.version,
      created_at: stash.created_at,
      updated_at: stash.updated_at,
      total_size: files.reduce((sum, f) => sum + (f.size as number), 0),
    }),
    ...context,
    files,
  };
}

/** `read_stash_file`. */
export function formatFile(file: StashFile): Fields {
  return { ...fileFields(toFileInfo(file)), content: file.content };
}

/** `read_stash_file` with `section` or `lines`. */
export function formatFilePart(file: StashFile, { content, ...place }: FilePart): Fields {
  return { filename: file.filename, ...place, content };
}

/**
 * Answer of `create_stash` and `update_stash`: the full ID, and the names to
 * check; `echo` is what `echoFields` gives.
 */
export function formatWrite(stash: Stash, echo: Fields = {}): Fields {
  return {
    ...dropEmpty({ id: stash.id, version: stash.version, name: stash.name }),
    files: stash.files.map((f) => f.filename),
    ...echo,
  };
}

/** Answer to a write of state or links alone, which makes no new version. */
export function formatNotes(stash: Stash, changed: boolean, related: Fields = {}): Fields {
  return {
    ...dropEmpty({ id: stash.id, version: stash.version, name: stash.name }),
    ...(changed ? { saved: true } : { unchanged: true }),
    ...related,
  };
}

/** Answer of `archive_stash`; the flag is the news here, so it is given either way. */
export function formatArchived(stash: Stash): Fields {
  return { ...dropEmpty({ id: stash.id, name: stash.name }), archived: stash.archived };
}

/** Answer of `delete_stash`: names the stash that went, as a short ID was enough to delete it. */
export function formatDeleted(stash: { id: string; name: string }): string {
  const name = stash.name ? `${JSON.stringify(stash.name)} ` : '';
  return `Stash ${name}(${stash.id}) deleted successfully.`;
}
