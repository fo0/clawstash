import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { checkScope, parseJsonBody } from '@/app/api/_helpers';
import { SeenSchema, formatZodError } from '@/server/validation';

// One value for the whole store, so a phone and a PC agree on what is new.
// `until` is what was set, `since` the date "changed" counts from: the same,
// or the last days while nothing is set.

// GET /api/seen
export async function GET(req: NextRequest) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const { knowledge } = getDb();
  return NextResponse.json({ until: knowledge.seen(), since: knowledge.since() });
}

// PUT /api/seen — `until` is `as_of` of the answer that was looked at
export async function PUT(req: NextRequest) {
  const scope = await checkScope(req, 'write');
  if (!scope.ok) return scope.response;

  const body = await parseJsonBody(req);
  if ('error' in body) return body.error;
  const parsed = SeenSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: formatZodError(parsed.error) }, { status: 400 });
  }
  const { until } = parsed.data;
  // It would hide changes nobody has seen yet.
  if (until !== null && Date.parse(until) > Date.now()) {
    return NextResponse.json({ error: 'until: lies in the future' }, { status: 400 });
  }

  const { knowledge } = getDb();
  const previous = knowledge.setSeen(until);
  return NextResponse.json({ until: knowledge.seen(), since: knowledge.since(), previous });
}
