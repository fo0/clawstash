/**
 * Reading the body of a request within bounds. Requests with a body do not go
 * through the middleware (see its matcher), so nothing else limits them. Call
 * this after the token is checked.
 */
import { MAX_IMPORT_SIZE, MAX_REQUEST_SIZE } from './validation';

/** A body up to this size is read at any time; larger ones share `SHARED_BYTES`. */
const ALWAYS_READ = 10 * 1024 * 1024;
/**
 * What the larger bodies being read may take up together: one import, or two
 * stashes. Without it a few parallel uploads would fill the memory of the
 * process, in open mode without any token.
 */
const SHARED_BYTES = MAX_IMPORT_SIZE;
/**
 * Bytes of a JSON body that are not the inside of a string. A file is one long
 * string; 50 MB of `{},{},{}` would take 3 GB once parsed.
 */
const MAX_STRUCTURE = ALWAYS_READ;

/** On `globalThis`, because every route of a build has its own copy of this module. */
const shared = globalThis as unknown as { __clawstashLargeBodies?: number };

/** Why a body was not read; `message` is written for the caller. */
export interface BodyRefusal {
  status: 413 | 503;
  message: string;
}

export function isBodyRefusal(value: object): value is BodyRefusal {
  return 'status' in value;
}

const BUSY: BodyRefusal = {
  status: 503,
  message: 'The server is busy reading other large requests. Try again in a few seconds.',
};
/** Seconds, for the `Retry-After` header of a 503. */
export const BODY_RETRY_AFTER = '5';

function tooLarge(limit: number): BodyRefusal {
  const what = limit === MAX_REQUEST_SIZE ? ', all files of a stash together' : '';
  return {
    status: 413,
    message: `Request body too large (max ${limit / 1024 / 1024} MB${what})`,
  };
}

const TOO_MUCH_STRUCTURE: BodyRefusal = {
  status: 413,
  message: `Request body too large (max ${MAX_STRUCTURE / 1024 / 1024} MB of it outside of strings)`,
};

function structureBytes(json: Buffer): number {
  let bytes = 0;
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const byte = json[i];
    if (byte === 0x22 /* " */) inString = !inString;
    else if (inString) {
      if (byte === 0x5c /* \\ */) i++;
      continue;
    }
    bytes++;
  }
  return bytes;
}

/** The part of `SHARED_BYTES` one body takes. */
class Share {
  private taken = 0;

  /** False when there is no room for a body of this size now. */
  resize(size: number): boolean {
    const next = size > ALWAYS_READ ? size : 0;
    const others = (shared.__clawstashLargeBodies ?? 0) - this.taken;
    if (next > 0 && others + next > SHARED_BYTES) return false;
    shared.__clawstashLargeBodies = others + next;
    this.taken = next;
    return true;
  }

  release(): void {
    this.resize(0);
  }
}

/**
 * Reads what a refused request still sends and throws it away. A client that
 * sends first and reads the answer after it would otherwise see a closed
 * connection instead of the reason.
 */
export async function discardBody(req: Request): Promise<void> {
  const reader = req.body?.getReader();
  while (reader && !(await reader.read()).done);
}

/** Runs `read` while the body of `req`, of `size` bytes, has its share. */
export async function withBodyShare<T>(
  req: Request,
  size: number,
  read: () => Promise<T>,
): Promise<T | BodyRefusal> {
  const share = new Share();
  if (!share.resize(size)) {
    await discardBody(req);
    return BUSY;
  }
  try {
    return await read();
  } finally {
    share.release();
  }
}

/** The JSON body as text, or why it was not read. A read that breaks off throws. */
export async function readBody(
  req: Request,
  limit = MAX_REQUEST_SIZE,
): Promise<{ text: string } | BodyRefusal> {
  const share = new Share();
  const fits = (size: number) =>
    size > limit ? tooLarge(limit) : share.resize(size) ? undefined : BUSY;
  try {
    const declared = Number(req.headers.get('content-length'));
    let refusal = fits(declared);
    let chunks: Uint8Array[] = [];
    let size = 0;
    const reader = req.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      // As in `discardBody`.
      if (refusal) continue;
      size += value.byteLength;
      refusal = fits(Math.max(size, declared));
      chunks.push(value);
      if (refusal) {
        chunks = [];
        share.release();
      }
    }
    if (refusal) return refusal;
    const body = Buffer.concat(chunks);
    if (size > MAX_STRUCTURE && structureBytes(body) > MAX_STRUCTURE) return TOO_MUCH_STRUCTURE;
    const text = body.toString('utf8');
    // `Request.json()` drops a byte order mark as well.
    return { text: text.startsWith('\uFEFF') ? text.slice(1) : text };
  } finally {
    share.release();
  }
}
