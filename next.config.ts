import type { NextConfig } from 'next';
import { CACHE_CONTROL_API, CORS_HEADERS, SECURITY_HEADERS } from './src/server/response-headers';

const API_HEADERS = Object.entries({
  ...CORS_HEADERS,
  ...SECURITY_HEADERS,
  'Cache-Control': CACHE_CONTROL_API,
}).map(([key, value]) => ({ key, value }));

const nextConfig: NextConfig = {
  // Use server-side external packages for native modules
  serverExternalPackages: ['better-sqlite3'],
  // Output standalone build for Docker
  output: 'standalone',
  // Don't advertise the framework via `X-Powered-By: Next.js` (response-header
  // fingerprinting hygiene — complements the security headers set in
  // src/middleware.ts, which adds but cannot remove this Next-added header).
  poweredByHeader: false,
  // Switch off the built-in image optimizer. Nothing in the app renders
  // `next/image` and `public/` holds no images, yet `/_next/image` is served
  // by default and unauthenticated: any caller can make the server fetch a
  // local path of its choosing and, for an image, run sharp on it. That
  // endpoint is the reach path of the Image Optimization SSRF advisory in
  // Next.js and the librsvg advisory in sharp. With `unoptimized: true`
  // Next.js answers `/_next/image` with 404 before any fetch or resize.
  // Re-enable only together with a `next/image` use.
  images: {
    unoptimized: true,
  },
  experimental: {
    // For every request that goes through the middleware Next.js keeps up to this
    // much of the body in memory, before anyone looks at a token and for as long
    // as the connection lasts: at the default of 10 MB, 100 silent uploads to `/`
    // took 1.7 GB. No path left to the middleware takes a body (see its matcher),
    // so next to nothing is enough. The rest is read and dropped; the app page
    // answers such a request as before.
    proxyClientMaxBodySize: '1kb',
    // Paths in `headers()` below match as the routes do. Without it they would
    // also match `/API/x` and `/MCP`, under which the app page answers.
    caseSensitiveRoutes: true,
  },
  // The same headers `src/middleware.ts` sets, for the requests its matcher
  // leaves out: those with a body to `/api/` and `/mcp`. Where both run, the
  // middleware's values replace these.
  headers: async () => [
    { source: '/api/:path+', headers: API_HEADERS },
    { source: '/mcp', headers: API_HEADERS },
  ],
};

export default nextConfig;
