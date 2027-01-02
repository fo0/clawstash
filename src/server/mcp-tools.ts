import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { StashExtras } from '../knowledge-types';
import { answerRows } from './answer-rows';
import { SHORT_ID_LENGTH } from './db';
import type { ClawStashDB } from './db';
import { readFilePart } from './mcp-file-part';
import {
  errorResult,
  formatArchived,
  formatDeleted,
  formatFile,
  formatFilePart,
  formatNotes,
  formatStash,
  formatWrite,
  jsonResult,
  quoteInput,
  textResult,
} from './mcp-format';
import { contextFields, echoFields, formatOverview, overviewIds } from './mcp-format-knowledge';
import { formatChanges, formatList, formatSearch } from './mcp-format-lists';
import type { Extras } from './mcp-format-lists';
import { MAX_FOUND_PAGE } from './stores/list-query';
import type { McpAuthContext } from './mcp-server';
import type { ToolName } from './tool-defs';
import { MomentSchema } from './validation';

/** Tool handler shape. Args are validated against the tool's Zod schema by the SDK. */
export type ToolHandler = (args: Record<string, any>) => Promise<CallToolResult>;

export type RegisterTool = (name: ToolName, handler: ToolHandler) => void;

/** Named after a new version of a stash the agent has read before: fewer than after its creation. */
const RELATED_AFTER_UPDATE = 3;

interface SearchOptions {
  tag?: string;
  archived?: boolean;
  page?: number;
  limit?: number;
}

export function stashNotFoundResult(id: string): CallToolResult {
  return errorResult(
    `Stash ${quoteInput(id)} not found.` +
      (id.length < SHORT_ID_LENGTH
        ? ` Give the full ID or at least its first ${SHORT_ID_LENGTH} characters.`
        : ''),
  );
}

/**
 * The tools that read or change stashes. `register` checks the scope and
 * resolves `id` before a handler runs. `client` is the caller's name for the
 * access log, `gone` aborts when it no longer waits for an answer.
 */
export function registerStashTools(
  register: RegisterTool,
  db: ClawStashDB,
  { client, gone }: Pick<McpAuthContext, 'client' | 'gone'>,
): void {
  const log = (id: string, action: string) =>
    db.logAccess(id, 'mcp', action, undefined, undefined, client);

  register('get_overview', async ({ since }) => {
    const from = parseSince(db, since);
    if ('error' in from) return errorResult(from.error);
    const overview = db.knowledge.overview(from.since);
    return jsonResult(formatOverview(overview, db.shortStashIds(overviewIds(overview))));
  });

  // === Find ===

  /** Ranked search, shared by `search_stashes` and `list_stashes(search=...)`. */
  const search = (query: string, options: SearchOptions, since?: string) =>
    db.searches.inTurn((): CallToolResult => {
      const result = db.searchStashes(query, options);
      const rows = (options.page ?? 1) <= 1 ? answerRows(db, query, options) : [];
      const ids = result.stashes.map(({ id }) => id);
      return jsonResult(
        formatSearch(result, {
          shortIds: db.shortStashIds([...ids, ...rows.map(({ id }) => id)]),
          filtered: Boolean(options.tag) || options.archived !== undefined,
          extras: describeAll(db, ids, since),
          rows,
        }),
      );
    }, gone);

  register('search_stashes', async ({ query, tag, archived, limit, page }) =>
    search(query, { tag, archived, limit, page }),
  );

  // A search goes the way of `search_stashes`, as in REST `/api/stashes`:
  // otherwise it would be a slower, unranked scan with another order.
  register('list_stashes', async ({ search: query, since, tag, archived, page, limit }) => {
    const from = parseSince(db, since);
    if ('error' in from) return errorResult(from.error);
    const options = { tag, archived, page, limit };
    if (query) return search(query, options, from.since);

    const changed = from.since ? { since: from.since, is: true } : undefined;
    const result = changed
      ? db.findStashes({ ...options, changed, sort: 'changed' })
      : db.listStashes(options);
    const ids = result.stashes.map(({ id }) => id);
    const shortIds = db.shortStashIds(ids);
    const extras = describeAll(db, ids, from.since);
    return jsonResult(
      changed
        ? formatChanges({ ...result, since: changed.since.slice(0, 10) }, shortIds, extras)
        : formatList(result, shortIds, extras),
    );
  });

  // === Read ===

  register('read_stash', async ({ id, include_content }) => {
    const stash = include_content ? db.getStash(id) : db.getStashMeta(id);
    if (!stash) return stashNotFoundResult(id);
    log(id, 'read');
    const context = db.knowledge.context(id);
    const links = stash.links ?? [];
    const named = [
      ...links.map(({ to }) => to),
      ...context.related.map((tie) => tie.id),
      ...(context.belongs ? [context.belongs.id] : []),
    ];
    return jsonResult(formatStash(stash, contextFields(context, links, db.shortStashIds(named))));
  });

  register('read_stash_file', async ({ id, filename, section, lines }) => {
    const file = db.getStashFile(id, filename);
    if (!file) {
      const available = db.getStashMeta(id)?.files.map((f) => f.filename) ?? [];
      return errorResult(
        `File ${quoteInput(filename)} not found in stash "${id}". Available files: ${available.join(', ')}`,
      );
    }
    if (section === undefined && lines === undefined) {
      log(id, `read_file:${filename}`);
      return jsonResult(formatFile(file));
    }
    if (file.encoding === 'base64') {
      return errorResult(`"${filename}" is a binary file and has neither sections nor lines.`);
    }
    const part = readFilePart(file, { section, lines });
    if ('error' in part) return errorResult(part.error);
    log(id, `read_file:${filename}`);
    return jsonResult(formatFilePart(file, part));
  });

  // === Write ===

  /** What belongs to the stash just written, and what may be outdated by it. */
  const echo = (id: string, maxRelated?: number) => {
    const { related, check } = db.knowledge.echo(id);
    const ids = db.shortStashIds([...related, ...check].map((other) => other.id));
    return echoFields({ related, check }, ids, maxRelated);
  };

  register('create_stash', async ({ name, description, files, tags, metadata, state, links }) => {
    const input = { name, description, files, tags, metadata, state, links };
    const stash = db.createStash(input, 'mcp');
    log(stash.id, 'create');
    return jsonResult(formatWrite(stash, echo(stash.id)));
  });

  register('update_stash', async ({ id, state, links, ...input }) => {
    const { name, description, files, tags, metadata } = input;
    const content = { name, description, files, tags, metadata };
    const hasContent = Object.values(content).some((value) => value !== undefined);
    if (hasContent) {
      const stash = db.updateStash(id, { ...content, state, links }, 'mcp');
      if (!stash) return stashNotFoundResult(id);
      log(id, 'update');
      return jsonResult(formatWrite(stash, echo(id, RELATED_AFTER_UPDATE)));
    }

    // State and links alone make no new version, nor does a call without any field.
    const written = db.setStashNotes(id, { state, links }, 'mcp');
    if (!written) return stashNotFoundResult(id);
    const { stash, changed } = written;
    // `update` only for a new version: who wrote it is read from this line.
    if (changed) log(id, changed);
    if (changed === 'update') {
      return jsonResult(formatWrite(stash, echo(id, RELATED_AFTER_UPDATE)));
    }
    const { related } = links === undefined ? {} : echo(id);
    return jsonResult(formatNotes(stash, changed !== null, related ? { related } : {}));
  });

  register('archive_stash', async ({ id, archived }) => {
    const stash = db.archiveStash(id, archived);
    if (!stash) return stashNotFoundResult(id);
    log(id, archived ? 'archive' : 'unarchive');
    return jsonResult(formatArchived(stash));
  });

  // No log: access_log has ON DELETE CASCADE, so entries are removed with the
  // stash. The deletion is recorded in the non-cascading deletion_audit table
  // instead (BACKLOG #42).
  register('delete_stash', async ({ id }) => {
    const stash = db.getStashMeta(id);
    if (!stash || !db.deleteStash(id, { source: 'mcp' })) return stashNotFoundResult(id);
    return textResult(formatDeleted(stash));
  });

  // === Tags and numbers ===

  register('list_tags', async () => jsonResult(db.getAllTags()));

  register('get_tag_graph', async ({ tag, depth, min_weight, min_count, limit }) =>
    jsonResult(db.getTagGraph({ tag, depth, min_weight, min_count, limit })),
  );

  register('get_stats', async () => jsonResult(db.getStats()));
}

/** The date in stored form; `seen` is what the owner has looked at. As in REST. */
function parseSince(
  db: ClawStashDB,
  value: string | undefined,
): { since: string | undefined } | { error: string } {
  if (value === undefined) return { since: undefined };
  if (value === 'seen') return { since: db.knowledge.since() };
  const parsed = MomentSchema.safeParse(value);
  if (parsed.success) return { since: parsed.data };
  return { error: `Invalid 'since' value ${quoteInput(value)}. Use an ISO 8601 date or "seen".` };
}

/** `describe` for a page of any length. */
function describeAll(db: ClawStashDB, ids: string[], since?: string): Extras {
  const extras = new Map<string, StashExtras>();
  for (let start = 0; start < ids.length; start += MAX_FOUND_PAGE) {
    const known = db.knowledge.describe(ids.slice(start, start + MAX_FOUND_PAGE), since);
    for (const [id, fields] of known) extras.set(id, fields);
  }
  return extras;
}
