import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { checkScope, requireStashId } from '@/app/api/_helpers';

type Params = { params: Promise<{ id: string }> };

// GET /api/stashes/:id/related — what belongs to a stash and why
export async function GET(req: NextRequest, { params }: Params) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const stashId = requireStashId((await params).id);
  if ('error' in stashId) return stashId.error;
  return NextResponse.json(getDb().knowledge.context(stashId.id));
}
