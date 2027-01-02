import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import {
  checkScope,
  getAccessSource,
  parseJsonBody,
  getRequestInfo,
  writeWithLinks,
} from '@/app/api/_helpers';
import { answerSearch } from '@/app/api/_search';
import { answerRows } from '@/server/answer-rows';
import type { StashListItem } from '@/server/db';
import { CreateStashSchema, formatZodError } from '@/server/validation';
import { parseListParams } from './_list-params';

// GET /api/stashes - List stashes (FTS5 ranked search when search query is present)
export async function GET(req: NextRequest) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const params = parseListParams(req.nextUrl.searchParams);
  if ('error' in params) return params.error;

  const db = getDb();
  const { search, plain, find, since } = params;
  // The answer to a request without the new parameters stays as it always was.
  const withExtras = <T extends StashListItem>(result: { stashes: T[] }) => {
    const ids = result.stashes.map(({ id }) => id);
    const extras = db.knowledge.describe(ids, since);
    const stashes = result.stashes.map((stash) => ({ ...stash, ...extras.get(stash.id) }));
    return { ...result, stashes, ...(since !== undefined && { since }) };
  };

  // Use FTS5 ranked search when a search query is present
  if (search) {
    const work = () => {
      const result = db.searchStashes(search, plain);
      const rows = (plain.page ?? 1) === 1 ? answerRows(db, search, plain) : [];
      return {
        ...(find ? withExtras(result) : result),
        ...(rows.length > 0 && { rows }),
      };
    };
    return answerSearch(db.searches.inTurn(work, req.signal));
  }

  if (find) return NextResponse.json(withExtras(db.findStashes(find)));
  return NextResponse.json(db.listStashes(plain));
}

// POST /api/stashes - Create stash
export async function POST(req: NextRequest) {
  const scope = await checkScope(req, 'write');
  if (!scope.ok) return scope.response;

  const db = getDb();
  const body = await parseJsonBody(req);
  if ('error' in body) return body.error;

  const parsed = CreateStashSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: formatZodError(parsed.error) }, { status: 400 });
  }

  const source = getAccessSource(req);
  const result = writeWithLinks(() => db.createStash(parsed.data, source));
  if ('error' in result) return result.error;
  const stash = result.written;
  const { ip, userAgent } = getRequestInfo(req);
  db.logAccess(stash.id, source, 'create', ip, userAgent, scope.client);
  return NextResponse.json({ ...stash, ...db.knowledge.echo(stash.id) }, { status: 201 });
}
