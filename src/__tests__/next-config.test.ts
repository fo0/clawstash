import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';

// The app renders no `next/image`, so the built-in optimizer at `/_next/image`
// is pure attack surface: unauthenticated, and it fetches a caller-chosen
// local path server-side and resizes images with sharp.
// `unoptimized: true` makes Next.js answer that route with 404.
describe('next.config', () => {
  it('keeps the built-in image optimizer switched off', () => {
    expect(nextConfig.images?.unoptimized).toBe(true);
  });

  // Next.js keeps this much of every body that goes through the middleware, for
  // callers without a token as well. The default is 10 MB.
  it('lets a body on its way through the middleware take next to no memory', () => {
    expect(nextConfig.experimental?.proxyClientMaxBodySize).toBe('1kb');
  });

  // Otherwise the headers for the API would also go to the app page under `/API/x`.
  it('matches the paths of `headers()` as the routes do', () => {
    expect(nextConfig.experimental?.caseSensitiveRoutes).toBe(true);
  });
});
