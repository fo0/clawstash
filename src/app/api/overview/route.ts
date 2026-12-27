import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { MAX_OVERVIEW_DAYS, OverviewDaysSchema } from '@/server/validation';
import { checkScope, parseSince } from '@/app/api/_helpers';

// GET /api/overview[?days=&since=] — the main stashes with their ties and what changed.
// `days` chooses the main stashes among those that changed in that time; `auto` takes the
// recent ones first and fills up with older ones.
export async function GET(req: NextRequest) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const from = parseSince(req.nextUrl.searchParams.get('since'));
  if ('error' in from) return from.error;
  const days = OverviewDaysSchema.optional().safeParse(
    req.nextUrl.searchParams.get('days') ?? undefined,
  );
  if (!days.success) {
    return NextResponse.json(
      {
        error: `Invalid 'days' value. Use a whole number from 1 to ${MAX_OVERVIEW_DAYS}, or 'auto'.`,
      },
      { status: 400 },
    );
  }
  return NextResponse.json(getDb().knowledge.overview(from.since, days.data));
}
