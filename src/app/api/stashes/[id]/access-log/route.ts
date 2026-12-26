import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { checkScope, parsePositiveInt, requireStashId } from '@/app/api/_helpers';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const stashId = requireStashId((await params).id);
  if ('error' in stashId) return stashId.error;
  const { id } = stashId;
  const db = getDb();
  const limit = parsePositiveInt(req.nextUrl.searchParams.get('limit')) ?? 100;
  return NextResponse.json(db.getAccessLog(id, Math.min(limit, 1000)));
}
