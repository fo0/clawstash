import { describe, it, expect } from 'vitest';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { config } from '../middleware';

/**
 * The security headers only exist where the middleware runs, and the catch-all
 * page (`src/app/[...slug]/page.tsx`) serves the app under every path that is
 * not a route or an existing asset. So the matcher must cover every path — a
 * prefix left out of it is a prefix under which the app has no clickjacking
 * protection.
 */
describe('middleware matcher', () => {
  const paths = [
    '/',
    '/stash/0b8f6c1e-0000-4000-8000-000000000000',
    '/llms.txt',
    '/api/stashes',
    '/mcp',
    '/favicon.ico',
    '/_next/static/not-an-asset',
    '/_next/image',
  ];

  for (const path of paths) {
    it(`covers ${path}`, () => {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path })).toBe(true);
    });
  }
});
