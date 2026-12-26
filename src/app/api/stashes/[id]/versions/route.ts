import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import {
  checkScope,
  getAccessSource,
  getRequestInfo,
  parsePositiveInt,
  parseNonNegativeInt,
  requireStashId,
} from '@/app/api/_helpers';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const stashId = requireStashId((await params).id);
  if ('error' in stashId) return stashId.error;
  const { id } = stashId;
  const db = getDb();
  // Optional pagination for large version histories (BACKLOG #8). `limit`
  // must be >= 1; `offset` accepts 0 (first page). Absent/invalid -> full list.
  const limit = parsePositiveInt(req.nextUrl.searchParams.get('limit'));
  const offset = parseNonNegativeInt(req.nextUrl.searchParams.get('offset'));
  const versions = db.getStashVersions(id, { limit, offset });
  const { ip, userAgent } = getRequestInfo(req);
  db.logAccess(id, getAccessSource(req), 'read_versions', ip, userAgent, scope.client);
  return NextResponse.json(versions);
}
