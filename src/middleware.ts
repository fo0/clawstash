import { NextRequest, NextResponse } from 'next/server';
import { CACHE_CONTROL_API, CORS_HEADERS, SECURITY_HEADERS } from './server/response-headers';

// ---------------------------------------------------------------------------
// Rate limiting for /api/admin/auth and /api/tokens/validate has moved to
// the route handlers themselves (src/server/auth-rate-limit.ts), because:
//   1. Middleware runs in Edge runtime, route handlers in Node runtime —
//      separate `globalThis`, so state cannot be shared.
//   2. We want to RESET the counter on a successful login (so a legitimate
//      user who eventually got the password right isn't locked out for the
//      rest of the 15-min window). The reset must happen in the same
//      runtime that holds the counter.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// HSTS — the one security header that depends on the request
// ---------------------------------------------------------------------------

// `Strict-Transport-Security` pins the host to HTTPS in every browser that
// has seen the header once. ClawStash is documented/designed for plain-HTTP
// LAN deployments (Docker serves http://host:3000), so emitting HSTS
// unconditionally would lock those browsers out of legitimate plain-HTTP
// access for `max-age`. It is therefore sent ONLY when the request
// demonstrably arrived over HTTPS — either terminated by this server
// directly, or behind a trusted TLS-terminating reverse proxy
// (`TRUST_PROXY=1` + `x-forwarded-proto: https`). Browsers ignore HSTS
// received over plain HTTP anyway, so the gate costs nothing.
const STRICT_TRANSPORT_SECURITY = 'max-age=31536000'; // 1 year

// Self-describing agent endpoints that live OUTSIDE `/api/` but whose body is
// built from `getBaseUrl(req)` — i.e. from the request's own `Host` header
// (`src/app/api/_helpers.ts`). Their four siblings under `/api/`
// (`agent-skill`, `mcp-onboarding`, `mcp-spec`, `openapi`) are already covered
// by `isApiRoute` below and therefore never storable; `/llms.txt` was the one
// Host-reflecting response a shared cache or CDN in front of ClawStash could
// keep. A cache keyed on path alone would then hand every agent that fetches
// the discovery document a base URL an earlier caller chose via a spoofed
// `Host` header — the classic Host-header cache-poisoning shape, pointing
// agents (and the tokens they send) at an attacker's host. Mark them
// non-storable so the whole self-description surface is treated alike.
const NO_STORE_PATHS = new Set(['/llms.txt']);

function isHttpsRequest(req: NextRequest): boolean {
  if (req.nextUrl.protocol === 'https:') return true;
  // Mirrors isTrustedProxy() in src/server/auth-rate-limit.ts. That module
  // is Node-runtime-only (module-scope cleanup timer + node:crypto), so the
  // two-value check is inlined here instead of imported into the Edge
  // runtime — keep the condition in sync with isTrustedProxy().
  const trustProxy = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';
  if (!trustProxy) return false;
  // First (client-most) value wins in multi-hop chains; case-insensitive
  // because header values are proxy-controlled ('https' vs 'HTTPS').
  return req.headers.get('x-forwarded-proto')?.split(',')[0].trim().toLowerCase() === 'https';
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApiRoute = pathname.startsWith('/api/') || pathname === '/mcp';
  const isHttps = isHttpsRequest(req);

  // Handle CORS preflight for API/MCP routes
  if (isApiRoute && req.method === 'OPTIONS') {
    const headers: Record<string, string> = { ...CORS_HEADERS, ...SECURITY_HEADERS };
    if (isHttps) headers['Strict-Transport-Security'] = STRICT_TRANSPORT_SECURITY;
    return new NextResponse(null, { status: 204, headers });
  }

  // Build response with headers
  const response = NextResponse.next();

  // CORS headers on API/MCP routes
  if (isApiRoute) {
    for (const [key, value] of Object.entries(CORS_HEADERS)) {
      response.headers.set(key, value);
    }
  }

  // API/MCP responses carry stash content, token metadata and backup
  // configuration. Mark them non-storable so neither the browser cache nor
  // an intermediary keeps a copy. `Authorization` alone is not enough here:
  // ClawStash also accepts `?token=` (see server/auth.ts), and a response to
  // a request WITHOUT an Authorization header is storable by a shared cache
  // under RFC 9111 — so a proxy could serve one caller's stash to the next.
  // `NO_STORE_PATHS` extends the same rule to the Host-reflecting discovery
  // documents that sit outside `/api/`.
  if (isApiRoute || NO_STORE_PATHS.has(pathname)) {
    response.headers.set('Cache-Control', CACHE_CONTROL_API);
  }

  // Security headers on all routes
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(key, value);
  }

  // HSTS only over genuine HTTPS (see STRICT_TRANSPORT_SECURITY above)
  if (isHttps) {
    response.headers.set('Strict-Transport-Security', STRICT_TRANSPORT_SECURITY);
  }

  return response;
}

// Every path, on purpose. The usual Next.js exclusion of `_next/static`,
// `_next/image` and `favicon.ico` is a prefix match on the URL, not a check
// that the file exists: whatever is not a real asset falls through to
// `src/app/[...slug]/page.tsx`, which answers 200 with the complete app. A URL
// under an excluded prefix therefore served the login form and the UI without
// `X-Frame-Options` and the CSP. Real assets only gain the security headers;
// they keep the `Cache-Control: immutable` that Next.js sets. Do not add an
// exclusion back without making the paths under it stop rendering the app.
//
// The one exception are requests with a body to `/api/` and `/mcp`. For a
// request that goes through a middleware Next.js reads the whole body into
// memory before any route runs, so before any token is checked, and cuts it at
// `experimental.proxyClientMaxBodySize` without an error (10 MB by default): a
// larger stash came out as "Invalid JSON body". Past the middleware the route checks
// the token first and then reads the body with a limit of its own
// (`src/server/request-body.ts`). Such an answer has the same headers from
// `headers()` in `next.config.ts`, only HSTS is missing: whether to send it is
// known at runtime, and a browser has it from the page that sends the request.
//
// `next.config.ts` sets that size to next to nothing, so a route that takes a
// body has to be left out here.
//
// Next.js reads this object at build time: literals only.
export const config = {
  matcher: [
    '/((?!api/|mcp$).*)',
    {
      source: '/api/:path*',
      missing: [
        { type: 'header', key: 'content-length' },
        { type: 'header', key: 'transfer-encoding' },
      ],
    },
    {
      source: '/mcp',
      missing: [
        { type: 'header', key: 'content-length' },
        { type: 'header', key: 'transfer-encoding' },
      ],
    },
  ],
};
