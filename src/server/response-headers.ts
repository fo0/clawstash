/**
 * The response headers that are the same on every answer. `middleware.ts` sets
 * them, and `next.config.ts` sets them on `/api/` and `/mcp`, because requests
 * with a body do not go through the middleware there (see its matcher). Runs in
 * the Edge runtime and in the config, so it imports nothing.
 */

// ---------------------------------------------------------------------------
// CORS headers — permissive for AI agent access from any origin
// ---------------------------------------------------------------------------

// `Access-Control-Allow-Methods` must list every method a route handler
// actually exports, or the browser preflight rejects the call before it is
// sent. `PUT` was the drift: `PUT /api/backup/settings` exists (and is
// documented in docs/api-reference.md and the OpenAPI spec) but was absent
// here, so no cross-origin browser client could reach it. Regenerate with
// `grep -rhoE "export async function (GET|POST|PUT|PATCH|DELETE)" src/app`
// when a route gains a method.
//
// `Access-Control-Expose-Headers` is needed because only the CORS-safelisted
// response headers (Cache-Control, Content-Language, Content-Length,
// Content-Type, Expires, Last-Modified, Pragma) are readable from a
// cross-origin script. `Retry-After` carries the backoff for the 429 the auth
// rate limiter returns and `Allow` the supported methods for the 405 /mcp
// returns, so without this a cross-origin caller sees the status but not the
// one piece of information the status exists to deliver.
//
// `Mcp-Protocol-Version` is the header every Streamable HTTP MCP client sends
// on each request after `initialize` (MCP spec 2025-06-18; the SDK client sets
// it). Without it in `Access-Control-Allow-Headers`, a browser-based MCP
// client got through `initialize` and then had every follow-up call
// (`tools/list`, `tools/call`) refused at the preflight.
export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, X-Access-Source, X-Requested-With, Mcp-Protocol-Version',
  'Access-Control-Expose-Headers': 'Retry-After, Allow',
  'Access-Control-Max-Age': '86400',
};

// ---------------------------------------------------------------------------
// Security headers — safe defaults that don't break agent/LAN access
// ---------------------------------------------------------------------------

// `X-Frame-Options: DENY` blocks the admin UI from being rendered inside
// a third-party `<iframe>`, defending against clickjacking against the
// login form and any admin-scoped action surface. We use the legacy
// header (rather than CSP `frame-ancestors`) because it is universally
// honored by older browsers and is sufficient here — ClawStash never
// needs to be embedded.
//
// The Content-Security-Policy below is intentionally MINIMAL and ADDITIVE.
// It omits `script-src` / `style-src` / `default-src` on purpose so the
// Next.js inline runtime, React hydration, PrismJS highlighting, and the
// inline-SVG/style Mermaid rendering keep working WITHOUT a per-request
// nonce pipeline (a full script-restricting CSP needs nonces and is a
// larger, separately-tracked hardening task). The directives set here are
// pure defense-in-depth that cannot break current functionality:
//   - `base-uri 'self'`        blocks `<base>` href hijacking (reinforces the
//                              markdown sanitiser, which already strips <base>)
//   - `object-src 'none'`      blocks legacy plugin / <object>/<embed> vectors
//                              (the app never renders them)
//   - `frame-ancestors 'none'` modern clickjacking defense, complementing the
//                              legacy `X-Frame-Options: DENY` on browsers that
//                              prefer CSP over the legacy header
//   - `form-action 'self'`     stops an injected <form> from exfiltrating to a
//                              third-party origin
const CONTENT_SECURITY_POLICY = [
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

// `Permissions-Policy` restricts access to browser features the app never
// needs. Disabling camera, microphone, geolocation, and payment prevents a
// compromised dependency or injected script from silently accessing them.
// The header has no effect on ClawStash's functionality.
const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()';

// `Cross-Origin-Opener-Policy: same-origin` severs the `window.opener` link
// when a cross-origin page opens ClawStash in a popup. `X-Frame-Options: DENY`
// and CSP `frame-ancestors 'none'` above only cover the <iframe> case; the
// popup channel stays open without COOP, and it lets the opener navigate the
// ClawStash tab (phishing the admin login form, tabnabbing-style) and probe
// it through the window handle (`window.length`, named frames — XS-Leaks).
//
// Behaviour-neutral here: ClawStash never reads `window.opener` and never
// needs a handle back to an opener. Every external link it renders already
// carries `rel="noopener noreferrer"` (markdown link renderers in
// utils/markdown.ts and ui/content/markdown.ts), so no in-app flow depends on the
// opener relationship. The header is defined on documents only — browsers
// ignore it on the API/MCP JSON responses it is also emitted on, so it cannot
// interact with the deliberately permissive CORS policy above.
const CROSS_ORIGIN_OPENER_POLICY = 'same-origin';

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-DNS-Prefetch-Control': 'off',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'Permissions-Policy': PERMISSIONS_POLICY,
  'Cross-Origin-Opener-Policy': CROSS_ORIGIN_OPENER_POLICY,
};

// Applied to API/MCP responses only. Page responses keep Next.js's own
// caching headers so the static shell and `_next` assets stay cacheable.
export const CACHE_CONTROL_API = 'no-store';
