import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '../middleware';

/** HSTS goes by the entry of the outermost declared proxy, like the client address. */
describe('middleware HSTS', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Next.js makes the URL `https:` as soon as the header contains the word, so
  // that is the URL these requests have at runtime.
  function hsts(trustProxy: string, proto?: string, url = 'https://localhost:3000/'): boolean {
    vi.stubEnv('TRUST_PROXY', trustProxy);
    const headers = proto ? { 'x-forwarded-proto': proto } : undefined;
    return middleware(new NextRequest(url, { headers })).headers.has('Strict-Transport-Security');
  }

  it.each([
    ['1', 'https', true],
    ['1', 'HTTPS', true],
    ['1', 'http, https', true],
    ['1', 'https, http', false],
    ['true', 'https, http', false],
    ['2', 'https, http', true],
    ['2', 'https', true],
  ])('TRUST_PROXY=%s with "%s": %s', (trustProxy, proto, expected) => {
    expect(hsts(trustProxy, proto)).toBe(expected);
  });

  it('goes by the URL without a forwarded protocol', () => {
    expect(hsts('1')).toBe(true);
    expect(hsts('', undefined, 'http://localhost:3000/')).toBe(false);
  });
});
