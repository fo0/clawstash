import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { checkScope } from '@/app/api/_helpers';

export async function GET(req: NextRequest) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;
  const db = getDb();
  return NextResponse.json({ ...db.getStats(), ...db.getStoreHints() });
}
