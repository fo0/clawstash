import { NextResponse } from 'next/server';
import { z } from 'zod';
import { parsePositiveInt, parseSince, resolveStashIds } from '@/app/api/_helpers';
import { getDb } from '@/server/singleton';
import { MAX_RECORD_ID_LENGTH } from '@/server/validation';
import { LIST_SORTS, readCursor, type FindStashesOptions } from '@/server/stores/list-query';

const MAX_IDS = 100;

const FlagSchema = z
  .enum(['true', 'false'], "Use 'true' or 'false'.")
  .transform((value) => value === 'true');

const IDS_HINT = `Use up to ${MAX_IDS} stash IDs, separated by commas.`;

/** The parameters that came with #860. */
const NewParamsSchema = z.object({
  sort: z.enum(LIST_SORTS, `Use one of ${LIST_SORTS.join(', ')}.`).optional(),
  dir: z.enum(['asc', 'desc'], "Use 'asc' or 'desc'.").optional(),
  ended: FlagSchema.optional(),
  changed: FlagSchema.optional(),
  // Present but empty means none, not all: an empty list of favorites.
  ids: z
    .string()
    .transform((text) => text.split(',').flatMap((id) => id.trim() || []))
    .pipe(z.array(z.string().max(MAX_RECORD_ID_LENGTH, IDS_HINT)).max(MAX_IDS, IDS_HINT))
    .optional(),
  after: z
    .string()
    .transform((text, ctx) => {
      const cursor = readCursor(text);
      if (cursor) return cursor;
      ctx.addIssue({ code: 'custom', message: "Use 'next' of the answer before." });
      return z.NEVER;
    })
    .optional(),
});

const NEW_PARAMS = Object.keys(NewParamsSchema.shape);

export interface ListParams {
  search?: string;
  /** Of the plain list and of a search. */
  plain: { tag?: string; archived?: boolean; page?: number; limit?: number };
  /** Set when one of the new parameters is there: only then the answer gains fields. */
  find?: FindStashesOptions;
  /** Changes are looked up since this date. */
  since?: string;
}

const refuse = (error: string) => ({ error: NextResponse.json({ error }, { status: 400 }) });

export function parseListParams(params: URLSearchParams): ListParams | { error: NextResponse } {
  const archivedParam = params.get('archived');
  if (archivedParam !== null && archivedParam !== 'true' && archivedParam !== 'false') {
    // Previously, unrecognized values (`?archived=1`, `?archived=yes`) silently
    // collapsed to "list everything", which masked client bugs. Reject explicitly.
    return refuse("Invalid 'archived' value. Use 'true' or 'false'.");
  }
  const search = params.get('search') || undefined;
  const plain = {
    tag: params.get('tag') || undefined,
    archived: archivedParam === null ? undefined : archivedParam === 'true',
    page: parsePositiveInt(params.get('page')),
    limit: parsePositiveInt(params.get('limit')),
  };

  const sinceParam = params.get('since');
  const present = NEW_PARAMS.filter((name) => params.has(name));
  if (present.length === 0 && sinceParam === null) return { search, plain };
  if (search && present.length > 0) {
    return refuse(`'search' cannot be combined with '${present[0]}': hits come by relevance.`);
  }

  const parsed = NewParamsSchema.safeParse(
    Object.fromEntries(present.map((name) => [name, params.get(name)])),
  );
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    return refuse(`Invalid '${String(issue.path[0])}' value. ${issue.message}`);
  }
  const { ids: idsParam, changed, ...order } = parsed.data;
  if (order.after && plain.page) return refuse("Use either 'after' or 'page'.");

  const from = parseSince(sinceParam);
  if ('error' in from) return from;
  // Whether a stash has changed needs a date.
  const since = from.since ?? (changed === undefined ? undefined : getDb().knowledge.since());

  const resolved = idsParam && resolveStashIds(idsParam);
  if (resolved && 'error' in resolved) return resolved;

  return {
    search,
    plain,
    since,
    find: {
      ...plain,
      ...order,
      ids: resolved?.ids,
      changed: changed !== undefined && since !== undefined ? { since, is: changed } : undefined,
    },
  };
}
