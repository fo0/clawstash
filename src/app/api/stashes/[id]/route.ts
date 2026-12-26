import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import {
  checkScope,
  getAccessSource,
  parseJsonBody,
  getRequestInfo,
  requireStashId,
  writeWithLinks,
} from '@/app/api/_helpers';
import { UpdateStashSchema, formatZodError } from '@/server/validation';

type Params = { params: Promise<{ id: string }> };

// GET /api/stashes/:id
export async function GET(req: NextRequest, { params }: Params) {
  const scope = checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  const stashId = requireStashId((await params).id);
  if ('error' in stashId) return stashId.error;
  const { id } = stashId;
  const db = getDb();
  const stash = db.getStash(id);
  if (!stash) {
    return NextResponse.json({ error: 'Stash not found' }, { status: 404 });
  }
  const { ip, userAgent } = getRequestInfo(req);
  db.logAccess(stash.id, getAccessSource(req), 'read', ip, userAgent, scope.client);
  return NextResponse.json(stash);
}

// PATCH /api/stashes/:id
export async function PATCH(req: NextRequest, { params }: Params) {
  const scope = checkScope(req, 'write');
  if (!scope.ok) return scope.response;

  const body = await parseJsonBody(req);
  if ('error' in body) return body.error;

  const parsed = UpdateStashSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: formatZodError(parsed.error) }, { status: 400 });
  }

  const stashId = requireStashId((await params).id);
  if ('error' in stashId) return stashId.error;
  const { id } = stashId;
  const db = getDb();
  const { state, links, archived, backup_enabled, ...content } = parsed.data;
  const source = getAccessSource(req);
  const { ip, userAgent } = getRequestInfo(req);
  const log = (action: string) => db.logAccess(id, source, action, ip, userAgent, scope.client);

  // State, links and flags alone make no new version: `setStashNotes` stores
  // them in ONE transaction, so that `archived` and `backup_enabled` sent
  // together can never leave one flag flipped and the other not (BACKLOG #114).
  // Alongside content fields they pass through to updateStash, for the same
  // reason: a thrown content change must not leave a flag flipped.
  const hasContent = Object.values(content).some((value) => value !== undefined);
  const hasNotes = [state, links, archived, backup_enabled].some((value) => value !== undefined);
  const result = writeWithLinks(() => {
    if (!hasContent && hasNotes) {
      return db.setStashNotes(id, { state, links, archived, backup_enabled }, source);
    }
    const stash = db.updateStash(id, parsed.data, source);
    return stash && { stash, changed: 'update' as const };
  });
  if ('error' in result) return result.error;
  if (!result.written) {
    return NextResponse.json({ error: 'Stash not found' }, { status: 404 });
  }

  const { stash, changed } = result.written;
  // `update` only for a new version: who wrote it is read from this line.
  if (changed) log(changed);
  // One row per flag this PATCH sets, each with its specific action verb.
  if (archived !== undefined) log(archived ? 'archive' : 'unarchive');
  if (backup_enabled !== undefined) log(backup_enabled ? 'backup_enable' : 'backup_disable');

  return NextResponse.json(changed === 'update' ? { ...stash, ...db.knowledge.echo(id) } : stash);
}

// DELETE /api/stashes/:id
// No logAccess here: access_log has ON DELETE CASCADE on stash_id, so any log
// entry would be immediately removed with the stash. The deletion is instead
// recorded in the non-cascading deletion_audit table (BACKLOG #42).
export async function DELETE(req: NextRequest, { params }: Params) {
  const scope = checkScope(req, 'write');
  if (!scope.ok) return scope.response;

  const stashId = requireStashId((await params).id);
  if ('error' in stashId) return stashId.error;
  const { id } = stashId;
  const db = getDb();
  const { ip, userAgent } = getRequestInfo(req);
  const deleted = db.deleteStash(id, { source: getAccessSource(req), ip, userAgent });
  if (!deleted) {
    return NextResponse.json({ error: 'Stash not found' }, { status: 404 });
  }
  return new NextResponse(null, { status: 204 });
}
