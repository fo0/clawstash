import Database from 'better-sqlite3';

const SEPARATOR = 0;
const TOKEN_CHAR = 1;
/** Continues a token but cannot start one. */
const TOKEN_MARK = 2;

/** The BMP and the first supplementary plane; `charClassAbove` covers the rest. */
const CHAR_TABLE_SIZE = 0x20000;

/** Above the table only the tag and variation-selector plane separates tokens. */
function charClassAbove(code: number): number {
  return code >= 0xe0000 && code <= 0xe0fff ? SEPARATOR : TOKEN_CHAR;
}

/** The range unicode61 checks for diacritics inside a token. */
function isCombiningMark(code: number): boolean {
  return code >= 768 && code <= 817;
}

/**
 * SQLite's own `porter unicode61` tokenizer, made callable from JS.
 *
 * SQLite has no function that returns the tokens of a text, so the text goes
 * into a scratch FTS5 table with the tokenizer of `stashes_fts` and its terms
 * are read back. That keeps stemming, case folding and accent removal identical
 * to the search index instead of approximating them here. The scratch database
 * lives in memory only, and every call is rolled back.
 */
export class FtsTokenizer {
  private readonly insert: Database.Statement;
  private readonly select: Database.Statement;
  private readonly begin: Database.Statement;
  private readonly rollback: Database.Statement;
  private charTable?: Uint8Array;

  constructor() {
    const db = new Database(':memory:');
    // Same `tokenize` as `stashes_fts` (db-migrations.ts, version 8).
    db.exec(`
      CREATE VIRTUAL TABLE scratch USING fts5(text, tokenize='porter unicode61');
      CREATE VIRTUAL TABLE scratch_terms USING fts5vocab(scratch, instance);
    `);
    this.insert = db.prepare('INSERT INTO scratch (rowid, text) VALUES (?, ?)');
    this.select = db.prepare('SELECT doc, term FROM scratch_terms ORDER BY doc, offset');
    this.begin = db.prepare('BEGIN');
    this.rollback = db.prepare('ROLLBACK');
  }

  /** The index terms of each text, in text order. */
  terms(texts: string[]): string[][] {
    const result: string[][] = texts.map(() => []);
    if (texts.length === 0) return result;
    this.begin.run();
    try {
      texts.forEach((text, i) => this.insert.run(i, text));
      for (const { doc, term } of this.select.all() as { doc: number; term: string }[]) {
        result[doc].push(term);
      }
    } finally {
      this.rollback.run();
    }
    return result;
  }

  /**
   * How the tokenizer treats each code point below `CHAR_TABLE_SIZE`:
   * `SEPARATOR`, `TOKEN_CHAR` or `TOKEN_MARK`.
   *
   * `\p{L}`, `\p{N}` and `\p{Co}` are token characters, and so is everything
   * SQLite's older Unicode table does not know. Which symbols that includes
   * (many emoji) only SQLite can tell, so it is asked once per process. A few
   * rare signs that Unicode reclassified since then stay different; that only
   * moves a snippet by a word.
   */
  charClasses(): Uint8Array {
    if (this.charTable) return this.charTable;
    const table = new Uint8Array(CHAR_TABLE_SIZE);
    const unclear: number[] = [];
    for (let code = 0; code < CHAR_TABLE_SIZE; code++) {
      if (/[\p{L}\p{N}\p{Co}\p{Cn}]/u.test(String.fromCodePoint(code))) table[code] = TOKEN_CHAR;
      else if (code >= 0x80 && !(code >= 0xd800 && code <= 0xdfff)) unclear.push(code);
    }
    // `0<char>1` stays one term, unless the character splits it into `0` and `1`.
    const probe = unclear.map((code) => `0${String.fromCodePoint(code)}1`).join(' ');
    const [terms] = this.terms([probe]);
    let next = 0;
    for (const code of unclear) {
      if (terms[next] === '0') {
        next += 2;
      } else {
        next += 1;
        table[code] = isCombiningMark(code) ? TOKEN_MARK : TOKEN_CHAR;
      }
    }
    this.charTable = table;
    return table;
  }
}

let shared: FtsTokenizer | undefined;

/** One tokenizer per process: it holds no user data between calls. */
export function getFtsTokenizer(): FtsTokenizer {
  shared ??= new FtsTokenizer();
  return shared;
}

/** Steps through the tokens of a text the way `unicode61` splits it. */
export class TokenCursor {
  start = 0;
  end: number;

  /** `position` is the end of token `index`; by default the scan has not begun. */
  constructor(
    private readonly text: string,
    private readonly classes: Uint8Array,
    public index = -1,
    position = 0,
  ) {
    this.end = position;
  }

  next(): boolean {
    const { text, classes } = this;
    const { length } = text;
    let pos = this.end;
    let width = 1;
    for (; pos < length; pos += width) {
      const code = text.charCodeAt(pos);
      width = 1;
      if (isHighSurrogate(code)) {
        const pair = text.codePointAt(pos) as number;
        if (pair > 0xffff) width = 2;
        if (this.classOf(pair) === TOKEN_CHAR) break;
      } else if (classes[code] === TOKEN_CHAR) {
        break;
      }
    }
    if (pos >= length) {
      this.end = length;
      return false;
    }
    this.start = pos;
    for (pos += width; pos < length; pos += width) {
      const code = text.charCodeAt(pos);
      width = 1;
      if (isHighSurrogate(code)) {
        const pair = text.codePointAt(pos) as number;
        if (pair > 0xffff) width = 2;
        if (this.classOf(pair) === SEPARATOR) break;
      } else if (classes[code] === SEPARATOR) {
        break;
      }
    }
    this.end = pos;
    this.index++;
    return true;
  }

  private classOf(code: number): number {
    return code < CHAR_TABLE_SIZE ? this.classes[code] : charClassAbove(code);
  }
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}
