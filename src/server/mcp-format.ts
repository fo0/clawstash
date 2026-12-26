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
 * Pure functions, no database access: `mcp-server.ts` looks up, this module
 * formats.
 */
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type {
  SearchPlace,
  SearchStashItem,
  SearchStashesResult,
  Stash,
  StashFile,
  StashFileInfo,
  StashListItem,
  StashMeta,
} from './db-types';
import { toFileInfo } from './file-encoding';

/** Longest description in a list or search result, ellipsis included. */
export const LIST_DESCRIPTION_MAX = 160;
/** File names named per list item; more are given as `file_count`. */
export const LIST_FILES_MAX = 5;

type Fields = Record<string, unknown>;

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

/** One line of at most `max` characters, cut between words where possible. */
export function shorten(text: string, max = LIST_DESCRIPTION_MAX): string {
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
// Lists and search
// ---------------------------------------------------------------------------

function listItem(stash: StashListItem, shortIds: ShortIds): Fields {
  const names = stash.files.map((f) => f.filename);
  return {
    ...dropEmpty({
      id: shortIds.get(stash.id) ?? stash.id,
      name: stash.name,
      description: shorten(stash.description),
      tags: stash.tags,
      archived: stash.archived || undefined,
      updated: stash.updated_at.slice(0, 10),
    }),
    files: names.slice(0, LIST_FILES_MAX),
    ...(names.length > LIST_FILES_MAX ? { file_count: names.length } : {}),
  };
}

export function formatList(
  result: { stashes: StashListItem[]; total: number },
  shortIds: ShortIds,
): Fields {
  return { total: result.total, stashes: result.stashes.map((s) => listItem(s, shortIds)) };
}

function placeFields(place: SearchPlace): Fields {
  return dropEmpty({
    line: `${place.file}:${place.line}`,
    heading: place.heading,
    text: place.text,
  });
}

/** Where a hit matched. Name and tags stand in the item whole and need no snippet. */
function matchFields({ places, snippets }: SearchStashItem): Fields {
  if (places?.length) return { places: places.map(placeFields) };
  return dropEmpty({
    snippet: snippets?.file_content ?? snippets?.filenames ?? snippets?.description,
  });
}

/** `filtered`: a tag or archive filter was set, so stashes outside it were not looked at. */
export function formatSearch(
  result: SearchStashesResult,
  shortIds: ShortIds,
  filtered: boolean,
): Fields {
  const note =
    result.match === 'any' && result.total > 0
      ? `No stash ${filtered ? 'with this filter ' : ''}holds all words; these hold at least one.`
      : undefined;
  return {
    total: result.total,
    ...dropEmpty({ note }),
    stashes: result.stashes.map((s) => ({ ...listItem(s, shortIds), ...matchFields(s) })),
  };
}

// ---------------------------------------------------------------------------
// One stash
// ---------------------------------------------------------------------------

/**
 * `read_stash`. A stash with file content (`include_content`) yields the
 * content of its text files; base64 bytes stay out of this bulk read (#802):
 * they are no use as text and can dwarf every other file. `formatFile`
 * returns them.
 */
export function formatStash(stash: Stash | StashMeta): Fields {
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
    files,
  };
}

/** `read_stash_file`. */
export function formatFile(file: StashFile): Fields {
  return { ...fileFields(toFileInfo(file)), content: file.content };
}

/** Answer of `create_stash` and `update_stash`: the full ID, and the names to check. */
export function formatWrite(stash: Stash): Fields {
  return {
    ...dropEmpty({ id: stash.id, version: stash.version, name: stash.name }),
    files: stash.files.map((f) => f.filename),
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
