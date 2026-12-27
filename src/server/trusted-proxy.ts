/**
 * Which part of the `X-Forwarded-*` headers counts, by `TRUST_PROXY`.
 *
 * No Node imports: the middleware (Edge runtime) and the route handlers read
 * the headers through this one module, so the client address, the base URL and
 * the HTTPS check cannot disagree on what is trusted.
 */
import type { NextRequest } from 'next/server';

/**
 * Number of reverse proxies in front of the app, `0` = none declared.
 *
 * `TRUST_PROXY` is a whole number from `1` to `99`; `true` means `1`. Anything
 * else (`yes`, `TRUE`, `0`, an address) is off, so a typo never extends trust.
 */
export function trustedProxyHops(): number {
  const raw = process.env.TRUST_PROXY ?? '';
  if (raw === 'true') return 1;
  return /^[1-9]\d?$/.test(raw) ? Number(raw) : 0;
}

/**
 * The value the outermost declared proxy put into a forwarded header, or
 * `undefined` without a declared proxy or a value.
 *
 * A proxy that sets a forwarded header adds its entry at the end, so with `n`
 * such proxies the last `n` entries are theirs and whatever stands before them
 * came with the request.
 * The entry is therefore counted from the right. A list with fewer entries
 * than proxies (one of them replaces the header instead of adding to it) was
 * written by them alone, and its first entry is the outermost one.
 */
export function forwardedValue(req: NextRequest, header: string): string | undefined {
  const hops = trustedProxyHops();
  if (hops === 0) return undefined;
  const entries = req.headers.get(header)?.split(',') ?? [];
  return entries[Math.max(0, entries.length - hops)]?.trim() || undefined;
}

/**
 * Whether the request reached the server, or the outermost declared proxy,
 * over HTTPS.
 *
 * `nextUrl.protocol` is the fallback only: Next.js sets it to `https:` as soon
 * as `X-Forwarded-Proto` contains the word anywhere in the list, whoever wrote
 * it. Nothing but this response's own HSTS header and cookie attribute may
 * depend on the result.
 */
export function isHttpsRequest(req: NextRequest): boolean {
  const proto = forwardedValue(req, 'x-forwarded-proto');
  return proto ? proto.toLowerCase() === 'https' : req.nextUrl.protocol === 'https:';
}
