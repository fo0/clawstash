import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { checkScope, parseSince } from '@/app/api/_helpers';

// GET /api/overview[?since=] — the main stashes with their ties and what changed
export async function GET(req: NextRequest) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const from = parseSince(req.nextUrl.searchParams.get('since'));
  if ('error' in from) return from.error;
  return NextResponse.json(getDb().knowledge.overview(from.since));
}
