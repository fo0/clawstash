import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { checkScope, parsePositiveInt } from '@/app/api/_helpers';

const DEFAULT_DAYS = 30;

// GET /api/stashes/activity[?days=] — reads and writes by day, caller and stash
// (at most 90 days). `read` like the access log it is counted from: the names of
// the callers are token labels.
export async function GET(req: NextRequest) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const days = parsePositiveInt(req.nextUrl.searchParams.get('days')) ?? DEFAULT_DAYS;
  return NextResponse.json(getDb().knowledge.activity(days));
}
