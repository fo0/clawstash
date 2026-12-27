import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { z } from 'zod';
import { getDb } from '@/server/singleton';
import { ADMIN_PASSWORD, ADMIN_SESSION_HOURS } from '@/server/auth';
import { parseJsonBody } from '@/app/api/_helpers';
import { formatZodError } from '@/server/validation';
import { LOGIN_DEVICE_DAYS } from '@/server/stores/login-device-store';
import { isHttpsRequest } from '@/server/trusted-proxy';
import {
  checkAndRecordAuthAttempt,
  resetAuthAttempts,
  getClientIp,
  RATE_LIMIT_WINDOW_SEC,
} from '@/server/auth-rate-limit';
import type { Scope } from '@/server/auth-rate-limit';

const LoginBodySchema = z.object({
  password: z.string().min(1, 'Password is required'),
});

const DEVICE_COOKIE = 'clawstash_login_device';

/** Kept in memory before anyone is known, so no more than a password needs. */
const MAX_LOGIN_BODY = 16 * 1024;

/**
 * Compares without stopping at the first difference. Both sides are filled up
 * to one length, which `timingSafeEqual` asks for, so a guess of the wrong
 * length takes the same way as one of the right length.
 */
function sameText(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  const length = Math.max(left.length, right.length);
  const same = crypto.timingSafeEqual(
    Buffer.concat([left], length),
    Buffer.concat([right], length),
  );
  return same && left.length === right.length;
}

// Rate-limit state lives in an in-memory Map; this route MUST run on the
// Node runtime so the route handler can share state with itself across
// requests (Edge runtime has per-request isolation).
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const password = ADMIN_PASSWORD();

  if (!password) {
    return NextResponse.json({
      token: '',
      expiresAt: null,
      message: 'No ADMIN_PASSWORD configured - open access mode',
    });
  }

  // Parse + validate the body BEFORE recording a rate-limit attempt.
  // Otherwise a client posting 10 malformed bodies (no `password` field,
  // unparseable JSON, etc.) burns the bucket and locks out legitimate
  // users for 15 minutes without ever guessing a password.
  const body = await parseJsonBody(req, { limit: MAX_LOGIN_BODY });
  if ('error' in body) return body.error;
  const parsed = LoginBodySchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: formatZodError(parsed.error) }, { status: 400 });
  }
  const inputPassword = parsed.data.password;

  // Now we have a real password attempt — apply the throttle. A browser that
  // has logged in before has a bucket of its own, so what other clients do
  // cannot keep it out (`LoginDeviceStore`).
  const db = getDb();
  const device = db.loginDevices.identify(req.cookies.get(DEVICE_COOKIE)?.value, password);
  const [scope, client]: [Scope, string | undefined] = device
    ? ['login-device', device]
    : ['login', getClientIp(req, 'login')];
  const limit = checkAndRecordAuthAttempt(scope, client);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many login attempts. Please try again later.' },
      {
        status: 429,
        headers: { 'Retry-After': String(limit.retryAfter ?? RATE_LIMIT_WINDOW_SEC) },
      },
    );
  }

  if (!sameText(inputPassword, password)) {
    return NextResponse.json({ error: 'Invalid password' }, { status: 401 });
  }

  // Successful login — clear the counter so a legitimate user who mistyped
  // their password a few times before getting it right is not locked out for
  // the remainder of the 15-min window.
  resetAuthAttempts(scope, client);

  const hours = ADMIN_SESSION_HOURS();
  const session = db.createAdminSession(hours, password);

  const response = NextResponse.json({
    token: session.token,
    expiresAt: session.expiresAt,
  });
  // Only this route reads the cookie. `strict`: no other site can make the
  // browser spend the attempts of its own bucket.
  response.cookies.set(DEVICE_COOKIE, db.loginDevices.issue(password, device), {
    httpOnly: true,
    sameSite: 'strict',
    secure: isHttpsRequest(req),
    path: '/api/admin/auth',
    maxAge: LOGIN_DEVICE_DAYS * 24 * 60 * 60,
  });
  return response;
}
