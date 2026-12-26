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
  /** Not all of the body was read, so the answer has to close the connection. */
  close?: boolean;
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

type BodyReader = ReadableStreamDefaultReader<Uint8Array>;

/** How much of a refused request is still read when anyone may have sent it. */
const FROM_ANYONE = { bytes: MAX_REQUEST_SIZE, ms: 5000 };

/** False when the bounds were reached before the end. */
function drain(reader?: BodyReader, bounds?: typeof FROM_ANYONE): Promise<boolean> {
  if (!reader) return Promise.resolve(true);
  let late = false;
  const pump = async () => {
    for (let size = 0; !late && size <= (bounds?.bytes ?? Infinity);) {
      const { done, value } = await reader.read();
      if (done) return true;
      size += value.byteLength;
    }
    return false;
  };
  return new Promise((resolve) => {
    // One race for all of it: a race for every part would keep every part.
    const timer =
      bounds &&
      setTimeout(() => {
        late = true;
        resolve(false);
      }, bounds.ms);
    void pump()
      .catch(() => false)
      .then(resolve)
      .finally(() => clearTimeout(timer));
  });
}

/**
 * Reads what a refused request still sends and throws it away. A client that
 * sends first and reads the answer after it would otherwise see a closed
 * connection instead of the reason. Of a caller `fromAnyone`, without a valid
 * token, only so much; false when there was more. The answer then has to close
 * the connection, or Node.js reads on.
 */
export async function discardBody(req: Request, fromAnyone = false): Promise<boolean> {
  return drain(req.body?.getReader(), fromAnyone ? FROM_ANYONE : undefined);
}

/** The parts of a body, or why it was refused; `share` grows with what arrives. */
async function receive(
  req: Request,
  limit: number,
  share: Share,
): Promise<Uint8Array[] | BodyRefusal> {
  const reader = req.body?.getReader();
  const refuse = async (refusal: BodyRefusal): Promise<BodyRefusal> => {
    const ended = await drain(reader, limit < MAX_REQUEST_SIZE ? FROM_ANYONE : undefined);
    return ended ? refusal : { ...refusal, close: true };
  };
  if (Number(req.headers.get('content-length')) > limit) return refuse(tooLarge(limit));
  const parts: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.byteLength;
    // What arrived counts, not what is declared: a declaration costs nothing,
    // and two that never send it would keep out every other large body.
    if (size <= limit && share.resize(size)) continue;
    parts.length = 0;
    share.release();
    return refuse(size > limit ? tooLarge(limit) : BUSY);
  }
  return parts;
}

/**
 * Runs `take` with the parts of the body; they have their share until that is
 * done. A read that breaks off throws. A `limit` below `MAX_REQUEST_SIZE` is for
 * a route anyone may call.
 */
export async function withBody<T>(
  req: Request,
  limit: number,
  take: (parts: Uint8Array[]) => T | Promise<T>,
): Promise<T | BodyRefusal> {
  const share = new Share();
  try {
    const parts = await receive(req, limit, share);
    return Array.isArray(parts) ? await take(parts) : parts;
  } finally {
    share.release();
  }
}

/** The JSON body as text, or why it was not read; see `withBody`. */
export function readBody(
  req: Request,
  limit = MAX_REQUEST_SIZE,
): Promise<{ text: string } | BodyRefusal> {
  return withBody(req, limit, (parts) => {
    const body = Buffer.concat(parts);
    parts.length = 0;
    if (body.length > MAX_STRUCTURE && structureBytes(body) > MAX_STRUCTURE) {
      return TOO_MUCH_STRUCTURE;
    }
    const text = body.toString('utf8');
    // `Request.json()` drops a byte order mark as well.
    return { text: text.startsWith('\uFEFF') ? text.slice(1) : text };
  });
}
