import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { checkScope } from '@/app/api/_helpers';

// GET /api/overview/levels — the map for every time the web GUI zooms through, in one answer.
export async function GET(req: NextRequest) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  return NextResponse.json(await getDb().knowledge.levels());
}
