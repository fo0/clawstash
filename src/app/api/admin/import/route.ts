import { NextRequest, NextResponse } from 'next/server';
import AdmZip from 'adm-zip';
import { getDb } from '@/server/singleton';
import { checkAdmin, getRequestInfo, refusedBody } from '@/app/api/_helpers';
import {
  LINKS_FILE,
  MAX_KNOWLEDGE_FILE_SIZE,
  PLACES_FILE,
  checkLinkRows,
  checkPlaceRows,
} from '@/server/import-knowledge';
import { sanitizeLogValue, quoteLogValue } from '@/server/log-sanitize';
import { discardBody, isBodyRefusal, withBody } from '@/server/request-body';
import {
  MAX_IMPORT_SIZE,
  MAX_IMPORT_UNCOMPRESSED_SIZE,
  ImportStashRowSchema,
  ImportStashFileRowSchema,
  ImportStashVersionRowSchema,
  ImportStashVersionFileRowSchema,
  formatZodError,
} from '@/server/validation';

// adm-zip + Buffer + better-sqlite3 are Node-only. Pin the runtime so a future
// Next.js default change (or a misconfigured edge override) cannot silently
// route this handler to the Edge runtime, where it would fail with cryptic
// `Buffer is not defined` errors instead of a clear startup-time signal.
// Matches the convention used by every other route that touches the DB
// singleton from a non-idempotent path (admin/auth, admin/logout, admin/session,
// tokens/validate).
export const runtime = 'nodejs';

/**
 * POST /api/admin/import — replaces stash data with the uploaded export ZIP.
 *
 * Wipes `stash_*` and `access_log`; preserves `admin_sessions` and
 * `api_tokens` on purpose so the importing admin and any background agents
 * survive the swap. Foreign exports (from a different server) do NOT
 * carry their auth state across — operators must re-issue tokens / re-login
 * on the target server if needed. See `ClawStashDB.importAllData` for the
 * full reset order. Closes BACKLOG #83.
 */
export async function POST(req: NextRequest) {
  const admin = await checkAdmin(req);
  if (!admin.ok) return admin.response;

  try {
    // Reject oversized uploads before buffering the entire body into memory.
    // formData() reads the whole stream — without this guard a malicious admin
    // token could OOM the process by uploading a multi-GB body. We require an
    // explicit Content-Length header so chunked uploads (which would bypass
    // the size guard) are rejected up-front.
    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader === null) {
      await discardBody(req);
      return NextResponse.json(
        { error: 'Content-Length header required for import' },
        { status: 411 },
      );
    }
    const contentLength = Number.parseInt(contentLengthHeader, 10);
    if (!Number.isFinite(contentLength) || contentLength < 0) {
      return NextResponse.json({ error: 'Invalid Content-Length header' }, { status: 400 });
    }
    if (contentLength > MAX_IMPORT_SIZE) {
      await discardBody(req);
      return NextResponse.json({ error: 'Import file too large (max 100MB)' }, { status: 413 });
    }

    // Not `req.formData()`: the memory large bodies share is counted as they arrive.
    const { headers } = req;
    const formData = await withBody(req, MAX_IMPORT_SIZE, (parts) => {
      const body = new ReadableStream({
        pull(controller) {
          const part = parts.shift();
          if (part) controller.enqueue(part);
          else controller.close();
        },
      });
      return new Response(body, { headers }).formData();
    });
    if (isBodyRefusal(formData)) return refusedBody(formData);
    const file = formData.get('file');
    if (!file || !(file instanceof Blob)) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

    if (file.size > MAX_IMPORT_SIZE) {
      return NextResponse.json({ error: 'Import file too large (max 100MB)' }, { status: 413 });
    }
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const zip = new AdmZip(buffer);
    const entries = zip.getEntries();

    // Running total of already-inflated bytes. `MAX_IMPORT_SIZE` bounds only
    // the COMPRESSED upload, so a decompression bomb (a few MB of zeros
    // inflating to many GB) passes every check above and then OOMs the process
    // inside `entry.getData()`. Refuse before inflating, using the entry's
    // declared uncompressed size from the central directory.
    let inflatedBytes = 0;

    const readJson = (
      name: string,
      maxSize = MAX_IMPORT_UNCOMPRESSED_SIZE,
    ): Record<string, unknown>[] => {
      const entry = entries.find((e) => e.entryName === name);
      if (!entry) return [];
      if (entry.header.size > maxSize) {
        throw new Error(`Uncompressed ${name} exceeds the ${maxSize}-byte limit`);
      }
      inflatedBytes += entry.header.size;
      if (inflatedBytes > MAX_IMPORT_UNCOMPRESSED_SIZE) {
        throw new Error(
          `Uncompressed import data exceeds the ${MAX_IMPORT_UNCOMPRESSED_SIZE}-byte limit`,
        );
      }
      const parsed: unknown = JSON.parse(entry.getData().toString('utf8'));
      if (!Array.isArray(parsed)) {
        throw new Error(`Expected ${name} to contain a JSON array`);
      }
      return parsed as Record<string, unknown>[];
    };

    const stashes = readJson('stashes.json');
    const stash_files = readJson('stash_files.json');
    const stash_versions = readJson('stash_versions.json');
    const stash_version_files = readJson('stash_version_files.json');
    // Both absent from exports of older servers; a missing file reads as empty.
    const linkRows = readJson(LINKS_FILE, MAX_KNOWLEDGE_FILE_SIZE);
    const placeRows = readJson(PLACES_FILE, MAX_KNOWLEDGE_FILE_SIZE);

    if (stashes.length === 0) {
      return NextResponse.json({ error: 'No stash data found in ZIP file' }, { status: 400 });
    }

    // Validate row shapes before any DB writes. Closes BACKLOG #67.
    // Each row is validated with a Zod schema so corrupted / malicious export
    // ZIPs (empty id, non-JSON tags/metadata strings, out-of-range numbers,
    // wrong types) are rejected up-front with a clear 400 rather than tripping
    // the DB insert constraints or silently producing broken data.
    for (let i = 0; i < stashes.length; i++) {
      const parsed = ImportStashRowSchema.safeParse(stashes[i]);
      if (!parsed.success) {
        return NextResponse.json(
          { error: `Invalid stash row at index ${i}: ${formatZodError(parsed.error)}` },
          { status: 400 },
        );
      }
    }
    for (let i = 0; i < stash_files.length; i++) {
      const parsed = ImportStashFileRowSchema.safeParse(stash_files[i]);
      if (!parsed.success) {
        return NextResponse.json(
          { error: `Invalid stash_files row at index ${i}: ${formatZodError(parsed.error)}` },
          { status: 400 },
        );
      }
    }
    for (let i = 0; i < stash_versions.length; i++) {
      const parsed = ImportStashVersionRowSchema.safeParse(stash_versions[i]);
      if (!parsed.success) {
        return NextResponse.json(
          { error: `Invalid stash_versions row at index ${i}: ${formatZodError(parsed.error)}` },
          { status: 400 },
        );
      }
    }
    for (let i = 0; i < stash_version_files.length; i++) {
      const parsed = ImportStashVersionFileRowSchema.safeParse(stash_version_files[i]);
      if (!parsed.success) {
        return NextResponse.json(
          {
            error: `Invalid stash_version_files row at index ${i}: ${formatZodError(parsed.error)}`,
          },
          { status: 400 },
        );
      }
    }

    // Links and map places are extras: a row that cannot be kept is skipped and
    // counted, it does not fail the restore.
    const stashIds = new Set(stashes.map((s) => s.id));
    const links = checkLinkRows(linkRows, stashIds);
    const places = checkPlaceRows(placeRows, stashIds);

    const { ip, userAgent } = getRequestInfo(req);
    const result = getDb().importAllData({
      stashes,
      stash_files,
      stash_versions,
      stash_version_files,
      stash_links: links.rows,
      map_places: places.rows,
    });
    // ip/ua are attacker-influenced headers — quoteLogValue strips CR/LF and
    // other control chars (so they cannot forge extra [audit] lines) AND quotes
    // the value so printable text containing "[audit] ..." cannot be mistaken
    // for a separate field by an unanchored grep (#121).
    console.log(
      `[audit] admin import: timestamp=${new Date().toISOString()} ip=${quoteLogValue(ip)} ua=${quoteLogValue(userAgent)} stashes=${result.stashes} files=${result.files} skipped_links=${links.skipped} skipped_places=${places.skipped}`,
    );
    // Standard admin POST response shape: { success: true, message, ... }.
    const skipped = { links: links.skipped, places: places.skipped };
    return NextResponse.json({
      success: true,
      message: 'Import successful',
      imported: { ...result, links: links.rows.length, places: places.rows.length, skipped },
    });
  } catch (err) {
    // The error text is attacker-influenced: V8 `JSON.parse` failures embed
    // snippets of the uploaded ZIP's content, and our own `Expected … to
    // contain a JSON array` carries an attacker-controlled entry name. Route
    // the detail through sanitizeLogValue (strips CR/LF + control chars) so a
    // crafted upload cannot forge extra log lines. Same class as the [audit]
    // lines above. Closes BACKLOG #122.
    const detail = err instanceof Error ? err.message : String(err);
    console.error(`Import error: ${sanitizeLogValue(detail)}`);
    return NextResponse.json(
      { error: 'Failed to import data. Make sure the ZIP file is a valid ClawStash export.' },
      { status: 400 },
    );
  }
}
