import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { discardBody, isBodyRefusal, readBody, withBody } from '../request-body';
import { MAX_IMPORT_SIZE, MAX_REQUEST_SIZE } from '../validation';

/** Bodies are read before anything else limits them, so the bounds are here. */
const MB = 1024 * 1024;
const PART = new Uint8Array(MB).fill(0x61);
/** The first one opens a string, as the content of a file does. */
const START = PART.slice().fill(0x22, 0, 1);

/** A chunked request (or one that declares `length`) of `mb` parts; `gate` holds back its end. */
function upload(mb: number, { length, gate }: { length?: number; gate?: Promise<void> } = {}) {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (sent < mb) {
          return controller.enqueue(sent++ === 0 ? START : PART);
        }
        await gate;
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const headers = length === undefined ? undefined : { 'content-length': String(length) };
  const init = { method: 'POST', body, headers, duplex: 'half' };
  return { req: new Request('http://localhost/', init as RequestInit), sent: () => sent };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const post = (body: string | Uint8Array<ArrayBuffer>) =>
  new Request('http://localhost/', { method: 'POST', body });

describe('readBody', () => {
  it('gives the text as Request.json() reads it', async () => {
    expect(await readBody(post('{"a":"ä€😀"}'))).toEqual({ text: '{"a":"ä€😀"}' });
    expect(await readBody(post('\uFEFF{}'))).toEqual({ text: '{}' });
    expect(await readBody(new Request('http://localhost/', { method: 'POST' }))).toEqual({
      text: '',
    });
  });

  it('refuses what declares too much', async () => {
    const { req, sent } = upload(3, { length: MAX_REQUEST_SIZE + 1 });
    const refusal = await readBody(req);
    expect(refusal).toEqual({
      status: 413,
      message: 'Request body too large (max 50 MB, all files of a stash together)',
    });
    // Otherwise the client would see a closed connection instead of the answer.
    expect(sent()).toBe(3);
  });

  it('refuses a chunked body beyond the limit, after its end', async () => {
    const small = upload(4);
    expect(await readBody(small.req, 2 * MB)).toEqual({
      status: 413,
      message: 'Request body too large (max 2 MB)',
    });
    expect(small.sent()).toBe(4);
    expect(await readBody(upload(2).req, 2 * MB)).toHaveProperty('text');
  });

  it('refuses a large body that is all brackets, not one that is all text', async () => {
    const brackets = post(`[${'{},'.repeat(4 * MB)}{}]`);
    expect(await readBody(brackets)).toMatchObject({ status: 413 });
    const quoted = JSON.stringify({ content: '{},"\\'.repeat(3 * MB) });
    expect(await readBody(post(quoted))).toEqual({ text: quoted });
  });
});

describe('the memory large bodies share', () => {
  it('is taken by two stashes at once, however they are sent; small ones always pass', async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const bodies = [upload(50, { length: 50 * MB, gate }), upload(50, { gate })];
    const [first, second] = bodies.map(({ req }) => readBody(req));
    while (bodies.some(({ sent }) => sent() < 50)) await tick();

    const busy = { status: 503, message: expect.stringMatching(/Try again/) };
    expect(await readBody(upload(11, { length: 11 * MB }).req)).toEqual(busy);
    expect(await readBody(upload(11).req)).toEqual(busy);
    expect(await withBody(upload(11).req, MAX_IMPORT_SIZE, () => 'read')).toEqual(busy);
    expect(await readBody(upload(10).req)).toHaveProperty('text');

    open();
    expect(isBodyRefusal(await first)).toBe(false);
    expect(isBodyRefusal(await second)).toBe(false);
    expect(await withBody(upload(100).req, MAX_IMPORT_SIZE, () => 'read')).toBe('read');
  });

  it('counts what arrived, not what was declared', async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const slow = [1, 2, 3].map(() => upload(1, { length: 50 * MB, gate }));
    const held = slow.map(({ req }) => readBody(req));
    while (slow.some(({ sent }) => sent() < 1)) await tick();
    expect(await readBody(upload(50, { length: 50 * MB }).req)).toHaveProperty('text');
    expect(await withBody(upload(100).req, MAX_IMPORT_SIZE, () => 'read')).toBe('read');
    open();
    await Promise.all(held);
  });

  it('is held until the body is used', async () => {
    const inside = await withBody(upload(100).req, MAX_IMPORT_SIZE, () => readBody(upload(11).req));
    expect(inside).toMatchObject({ status: 503 });
  });

  it('is given back when a body breaks off or is refused', async () => {
    const broken = new ReadableStream({
      start(controller) {
        controller.enqueue(PART);
        controller.error(new Error('gone'));
      },
    });
    const init = { method: 'POST', body: broken, duplex: 'half' } as RequestInit;
    const headers = { 'content-length': String(40 * MB) };
    for (let i = 0; i < 3; i++) {
      await expect(readBody(new Request('http://localhost/', init))).rejects.toThrow();
      init.body = new ReadableStream({ start: (c) => c.error(new Error('gone')) });
      init.headers = headers;
      expect(await readBody(upload(51).req)).toMatchObject({ status: 413 });
    }
    expect(await withBody(upload(100).req, MAX_IMPORT_SIZE, () => 'read')).toBe('read');
  });
});

describe('a body from anyone', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => void vi.useRealTimers());

  /** Sends one character after each of these waits. */
  const slowly = (...waits: number[]) => {
    const body = new ReadableStream({
      async pull(controller) {
        const wait = waits.shift();
        if (wait === undefined) return controller.close();
        await new Promise((resolve) => setTimeout(resolve, wait));
        controller.enqueue(new TextEncoder().encode('1'));
      },
    });
    const init = { method: 'POST', body, duplex: 'half' };
    return new Request('http://localhost/', init as RequestInit);
  };

  it('may be slow, but has to arrive within seconds', async () => {
    const slow = readBody(slowly(2000, 2000), 1024);
    const tooSlow = readBody(slowly(2000, 2000, 2000), 1024);
    const known = readBody(slowly(2000, 2000, 2000));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await slow).toEqual({ text: '11' });
    expect(await tooSlow).toEqual({
      status: 408,
      message: expect.stringMatching(/in time/),
      close: true,
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await known).toEqual({ text: '111' });
  });

  it('is told its limit in a unit that fits', async () => {
    expect(await readBody(post('x'.repeat(16 * 1024 + 1)), 16 * 1024)).toEqual({
      status: 413,
      message: 'Request body too large (max 16 KB)',
    });
  });
});

describe('what is still read of a refused request', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => void vi.useRealTimers());
  const never = new Promise<void>(() => {});

  it('is all of it for a known caller', async () => {
    const { req, sent } = upload(120);
    expect(await discardBody(req)).toBe(true);
    expect(sent()).toBe(120);
  });

  it('is one request at most when anyone may have sent it', async () => {
    const whole = upload(50);
    expect(await discardBody(whole.req, true)).toBe(true);
    const more = upload(80);
    expect(await discardBody(more.req, true)).toBe(false);
    expect(more.sent()).toBeLessThan(55);
    expect(await discardBody(new Request('http://localhost/'), true)).toBe(true);
  });

  it('is what comes within seconds when anyone may have sent it', async () => {
    const silent = discardBody(upload(1, { gate: never }).req, true);
    const login = readBody(upload(3, { gate: never }).req, MB);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await silent).toBe(false);
    expect(await login).toMatchObject({ status: 413, close: true });
  });
});
