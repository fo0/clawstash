import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { checkScope } from '@/app/api/_helpers';
import { answerSearch } from '@/app/api/_search';

// GET /api/overview/levels — the map for every time the web GUI zooms through, in one answer;
// with `search` that of the hits which GET /api/stashes lists for the same `search` and `tag`.
export async function GET(req: NextRequest) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const search = req.nextUrl.searchParams.get('search') || undefined;
  const tag = req.nextUrl.searchParams.get('tag') || undefined;
  if (tag && !search) {
    // The whole map would look like an answer for the tag.
    return NextResponse.json({ error: "'tag' needs a 'search'." }, { status: 400 });
  }
  const { knowledge } = getDb();
  if (search) return answerSearch(knowledge.levelsOf(search, tag, req.signal));
  return NextResponse.json(await knowledge.levels());
}
