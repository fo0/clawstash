import { NextRequest, NextResponse } from 'next/server';
import { ZipArchive } from 'archiver';
import { getDb } from '@/server/singleton';
import { checkAdmin, getRequestInfo } from '@/app/api/_helpers';
import { LINKS_FILE, PLACES_FILE } from '@/server/import-knowledge';
import { quoteLogValue } from '@/server/log-sanitize';
import { formatExportTimestamp } from '@/utils/format';

// archiver + Buffer.concat + better-sqlite3 are Node-only. Pin the runtime so
// a future Next.js default change (or misconfigured edge override) cannot
// silently route this handler to the Edge runtime, where `Buffer.concat` and
// `archiver` would fail. Matches the import-route pin and the convention
// already used by the rate-limit-bound auth routes.
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const admin = await checkAdmin(req);
  if (!admin.ok) return admin.response;

  try {
    const { ip, userAgent } = getRequestInfo(req);
    const db = getDb();
    const data = db.exportAllData();
    // Capture a single export timestamp so the filename suffix and the
    // manifest's `exportedAt` field always agree (previously two separate
    // `new Date()` calls could differ by milliseconds — visibly so across
    // a second / minute / day boundary).
    const exportedAt = new Date();
    const timestamp = formatExportTimestamp(exportedAt);
    // ip/ua are attacker-influenced headers — quoteLogValue strips CR/LF and
    // other control chars (so they cannot forge extra [audit] lines) AND quotes
    // the value so printable text containing "[audit] ..." cannot be mistaken
    // for a separate field by an unanchored grep (#121).
    console.log(
      `[audit] admin export: timestamp=${exportedAt.toISOString()} ip=${quoteLogValue(ip)} ua=${quoteLogValue(userAgent)} stashes=${data.stashes.length}`,
    );

    // Stream ZIP output via archiver -> ReadableStream so the response does
    // not accumulate the entire ZIP in memory before the first byte is sent.
    // Note: exportAllData() above still loads all DB rows into JS objects,
    // so total heap usage scales with the DB size — streaming the archiver
    // output avoids a second full-ZIP copy in the `chunks` buffer.
    const archive = new ZipArchive({ zlib: { level: 9 } });

    // Set once the consumer is gone (client disconnect / `stream.cancel()`).
    // Without it the archiver kept zipping the whole DB into a controller that
    // no longer accepts writes, and `enqueue()` threw out of archiver's `data`
    // listener on every remaining chunk.
    let aborted = false;

    const stream = new ReadableStream({
      start(controller) {
        archive.on('data', (chunk: Buffer) => {
          if (aborted) return;
          controller.enqueue(chunk);
        });
        archive.on('end', () => {
          if (!aborted) controller.close();
        });
        archive.on('error', (err: Error) => {
          if (!aborted) controller.error(err);
        });

        archive.append(JSON.stringify(data.stashes, null, 2), { name: 'stashes.json' });
        archive.append(JSON.stringify(data.stash_files, null, 2), { name: 'stash_files.json' });
        archive.append(JSON.stringify(data.stash_versions, null, 2), {
          name: 'stash_versions.json',
        });
        archive.append(JSON.stringify(data.stash_version_files, null, 2), {
          name: 'stash_version_files.json',
        });
        archive.append(JSON.stringify(data.stash_links, null, 2), { name: LINKS_FILE });
        archive.append(JSON.stringify(data.map_places, null, 2), { name: PLACES_FILE });
        archive.append(JSON.stringify({ exportedAt: exportedAt.toISOString(), version: '1.0' }), {
          name: 'manifest.json',
        });
        // Rejections surface through the 'error' listener above, so the
        // returned promise is intentionally not awaited here.
        void archive.finalize();
      },
      cancel() {
        // Stop compressing the rest of the database for a client that already
        // hung up, and release the archiver's buffers.
        aborted = true;
        archive.destroy();
      },
    });

    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="clawstash-export-${timestamp}.zip"`,
      },
    });
  } catch (err) {
    console.error('Export error:', err);
    return NextResponse.json({ error: 'Failed to export data' }, { status: 500 });
  }
}
