import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NextRequest } from 'next/server';
import { getRequestInfo, MAX_LOGGED_IP_LENGTH, MAX_LOGGED_USER_AGENT_LENGTH } from '../_helpers';

/**
 * `getRequestInfo` feeds the persisted trail: `access_log`, `deletion_audit`
 * and the admin `[audit]` lines. `access_log` is capped by row count only, so
 * the two caller-written columns must be bounded here or a `read` token can
 * grow the database far past what that cap is sized for.
 */

// Minimal request stub — `getRequestInfo` only reads `req.headers.get(name)`.
function fakeRequest(headers: Record<string, string | undefined>): NextRequest {
  const lower: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  return {
    headers: {
      get: (name: string): string | null => lower[name.toLowerCase()] ?? null,
    },
  } as unknown as NextRequest;
}

describe('getRequestInfo', () => {
  const original = process.env.TRUST_PROXY;

  beforeEach(() => {
    delete process.env.TRUST_PROXY;
  });

  afterEach(() => {
    if (original === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = original;
  });

  it('passes an ordinary user agent through unchanged', () => {
    const ua =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
    expect(getRequestInfo(fakeRequest({ 'user-agent': ua })).userAgent).toBe(ua);
  });

  it('keeps a user agent of exactly the maximum length', () => {
    const ua = 'a'.repeat(MAX_LOGGED_USER_AGENT_LENGTH);
    expect(getRequestInfo(fakeRequest({ 'user-agent': ua })).userAgent).toBe(ua);
  });

  it('cuts an oversized user agent to the maximum length', () => {
    // 16 KB is Node's default budget for all request headers together.
    const ua = `agent/${'x'.repeat(16 * 1024)}`;
    const { userAgent } = getRequestInfo(fakeRequest({ 'user-agent': ua }));
    expect(userAgent).toHaveLength(MAX_LOGGED_USER_AGENT_LENGTH);
    expect(userAgent).toBe(ua.slice(0, MAX_LOGGED_USER_AGENT_LENGTH));
  });

  it('reports a missing or empty user agent as undefined', () => {
    expect(getRequestInfo(fakeRequest({})).userAgent).toBeUndefined();
    expect(getRequestInfo(fakeRequest({ 'user-agent': '' })).userAgent).toBeUndefined();
  });

  it('reads no client address without TRUST_PROXY', () => {
    const req = fakeRequest({ 'x-forwarded-for': '203.0.113.7', 'x-real-ip': '203.0.113.7' });
    expect(getRequestInfo(req).ip).toBeUndefined();
  });

  it('passes a forwarded client address through unchanged under TRUST_PROXY', () => {
    process.env.TRUST_PROXY = '1';
    const v6 = '2001:0db8:85a3:0000:0000:8a2e:0370:7334';
    expect(getRequestInfo(fakeRequest({ 'x-forwarded-for': '203.0.113.7' })).ip).toBe(
      '203.0.113.7',
    );
    expect(getRequestInfo(fakeRequest({ 'x-forwarded-for': `${v6}, 10.0.0.1` })).ip).toBe(v6);
  });

  it('cuts an oversized forwarded client address under TRUST_PROXY', () => {
    process.env.TRUST_PROXY = '1';
    const junk = 'z'.repeat(16 * 1024);
    for (const header of ['x-forwarded-for', 'x-real-ip']) {
      const { ip } = getRequestInfo(fakeRequest({ [header]: junk }));
      expect(ip).toHaveLength(MAX_LOGGED_IP_LENGTH);
    }
  });
});
