import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/server/singleton';
import { checkScope, getAccessSource, getRequestInfo, requireStashId } from '@/app/api/_helpers';
import { isValidFilename } from '@/server/validation';
import { binaryContentType } from '@/server/file-encoding';

type Params = { params: Promise<{ id: string; filename: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const scope = await checkScope(req, 'read');
  if (!scope.ok) return scope.response;

  // Next.js hands dynamic route params over already percent-decoded, so
  // `filename` is the stored name as-is. Decoding it a second time broke every
  // filename containing `%`: `50%off.md` (requested as `50%25off.md`) threw a
  // URIError and `a%41.txt` resolved to `aA.txt`. A malformed escape in the URL
  // never reaches this handler — Next.js rejects it while decoding the param.
  const { id: idParam, filename } = await params;
  // Symmetric validation with the write side: reject path separators,
  // `..` segments and null bytes after URL-decode. The DB lookup is by
  // exact match so traversal can't escape the row today, but rejecting
  // up-front gives a clearer 400 than a misleading 404 and prevents
  // future filesystem-backed storage from inheriting a known-bad path.
  if (!isValidFilename(filename)) {
    return NextResponse.json({ error: 'Filename contains invalid characters' }, { status: 400 });
  }
  const stashId = requireStashId(idParam);
  if ('error' in stashId) return stashId.error;
  const { id } = stashId;
  const db = getDb();
  const file = db.getStashFile(id, filename);
  if (!file) {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
  const { ip, userAgent } = getRequestInfo(req);
  db.logAccess(id, getAccessSource(req), `read_file:${file.filename}`, ip, userAgent, scope.client);
  // Escape the filename for safe use in the header. The quoted `filename=`
  // fallback must be printable ASCII: a header value is a ByteString, so a
  // name like `日本.md` threw while building the response (500). The real name
  // travels in `filename*` (RFC 6266 §4.3), which every current browser prefers.
  const safeFilename = file.filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encodedFilename = encodeURIComponent(file.filename);
  // Base64 files (#802) are served as their decoded bytes, always as a
  // download: `attachment` disposition, a Content-Type from a small extension
  // allowlist (SVG and anything unknown → application/octet-stream, so no
  // stored file becomes an active document on this origin) and an explicit
  // nosniff so the browser cannot second-guess that type.
  if (file.encoding === 'base64') {
    const bytes = new Uint8Array(Buffer.from(file.content, 'base64'));
    return new NextResponse(bytes, {
      headers: {
        'Content-Type': binaryContentType(file.filename),
        'Content-Length': String(bytes.byteLength),
        'Content-Disposition': `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodedFilename}`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  // Text: always declare UTF-8 charset so non-ASCII bytes render correctly
  // across browsers / proxies (otherwise some default to Latin-1), inline.
  return new NextResponse(file.content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `inline; filename="${safeFilename}"; filename*=UTF-8''${encodedFilename}`,
    },
  });
}
