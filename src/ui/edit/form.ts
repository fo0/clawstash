import {
  entriesToMetadata,
  metadataToEntries,
  type MetadataEntry,
} from '../../components/editor/MetadataEditor';
import type {
  CreateStashInput,
  FileEncoding,
  LinkInput,
  Stash,
  StashFileInput,
  StashLink,
  UpdateStashInput,
} from '../../types';
import { formatBytes } from '../../utils/format';
import { count } from '../shared/count';

/**
 * What the editor holds and what of it is sent, without a browser. The limits
 * mirror `src/server/validation.ts`, which stays the one that enforces them.
 */
export const MAX_NAME = 500;
export const MAX_FILENAME = 255;
export const MAX_DESCRIPTION = 50_000;
export const MAX_STATE = 500;
export const MAX_LINKS = 20;
export const MAX_FILES = 100;
/** Counted as the server does: the length of the string, for base64 the encoded one. */
export const MAX_CONTENT = 10 * 1024 * 1024;

export interface Row {
  /** Stays the same while the file is renamed or moved. */
  id: number;
  /** Its name in the stored version, '' for a new file. */
  was: string;
  filename: string;
  content: string;
  language: string;
  attachment: boolean;
  encoding: FileEncoding;
}

export interface Form {
  name: string;
  description: string;
  /** How it stands. */
  state: string;
  tags: string[];
  /** Without the state, which is stored among them. */
  metadata: MetadataEntry[];
  links: StashLink[];
  files: Row[];
}

let ids = 0;

export function rowOf(file: StashFileInput & { was?: string }): Row {
  const encoding = file.encoding === 'base64' ? 'base64' : 'utf8';
  return {
    id: ++ids,
    was: file.was ?? '',
    filename: file.filename,
    content: file.content,
    language: file.language ?? '',
    // The server forces the same.
    attachment: encoding === 'base64' || file.attachment === true,
    encoding,
  };
}

/** The metadata without the state. A `state` that is no text is the owner's own field. */
export function restOf(metadata: Record<string, unknown>): Record<string, unknown> {
  if (typeof metadata.state !== 'string') return metadata;
  const { state: _state, ...rest } = metadata;
  return rest;
}

export const stateOf = ({ metadata, state }: Pick<Stash, 'metadata' | 'state'>): string =>
  (typeof metadata.state === 'string' ? metadata.state : (state ?? '')).trim();

/** The editor always has a file in front; an agent can leave a stash without any. */
export const orBlank = (rows: Row[]): Row[] =>
  rows.length > 0 ? rows : [rowOf({ filename: '', content: '' })];

/** `rows` are those shown so far: a file that is still there keeps its id. */
export function formOf(stash: Stash, rows: readonly Row[] = []): Form {
  return {
    name: stash.name,
    description: stash.description,
    state: stateOf(stash),
    tags: stash.tags,
    metadata: metadataToEntries(restOf(stash.metadata)),
    links: stash.links ?? [],
    files: orBlank(
      stash.files.map((file) => {
        const row = rowOf({ ...file, was: file.filename });
        const known = rows.find((it) => it.was === file.filename);
        return known ? { ...row, id: known.id } : row;
      }),
    ),
  };
}

export const FIRST_FILE = 'notes.md';

export const blankForm = (): Form => ({
  name: '',
  description: '',
  state: '',
  tags: [],
  metadata: [],
  links: [],
  files: [rowOf({ filename: FIRST_FILE, content: '' })],
});

/** "Duplicate": everything but the links, which say something about the first one. */
export function copyOf(stash: Stash): Form {
  const form = formOf(stash);
  return { ...form, links: [], files: form.files.map((row) => ({ ...row, was: '' })) };
}

/** A name for one more file that is not taken. */
export function freeName(files: readonly Row[], wanted = FIRST_FILE): string {
  const taken = new Set(files.map((row) => row.filename.trim()));
  if (!taken.has(wanted)) return wanted;
  const dot = wanted.lastIndexOf('.');
  const [stem, end] = dot > 0 ? [wanted.slice(0, dot), wanted.slice(dot)] : [wanted, ''];
  for (let n = 2; ; n++) if (!taken.has(`${stem}-${n}${end}`)) return `${stem}-${n}${end}`;
}

// === What is sent ===

/** A row without name and text is nobody's work. */
const filled = (row: Row) => row.filename.trim() !== '' || row.content.trim() !== '';

const fileInput = (row: Row): StashFileInput => ({
  // The server looks files up by their exact name.
  filename: row.filename.trim(),
  content: row.content,
  // Of a binary file, too: an empty one would count as a change of it.
  language: row.language || undefined,
  attachment: row.attachment,
  encoding: row.encoding,
});

export const sameFile = (a: Row, b: Row): boolean =>
  a.filename.trim() === b.filename.trim() &&
  a.content === b.content &&
  a.language === b.language &&
  a.attachment === b.attachment &&
  a.encoding === b.encoding;

function sameFiles(a: readonly Row[], b: readonly Row[]): boolean {
  const [mine, theirs] = [a.filter(filled), b.filter(filled)];
  return mine.length === theirs.length && mine.every((row, i) => sameFile(row, theirs[i]!));
}

const linkInputs = (links: readonly StashLink[]): LinkInput[] =>
  links.map(({ to, as }) => ({ to, as }));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export type Field = keyof Form;

/** The fields that differ, in the order they are named to the reader. */
export function fieldsChanged(form: Form, start: Form): Field[] {
  const differs: Record<Field, boolean> = {
    name: form.name !== start.name,
    description: form.description !== start.description,
    state: form.state.trim() !== start.state.trim(),
    tags: !same(form.tags, start.tags),
    metadata: !same(entriesToMetadata(form.metadata), entriesToMetadata(start.metadata)),
    links: !same(linkInputs(form.links), linkInputs(start.links)),
    files: !sameFiles(form.files, start.files),
  };
  return (Object.keys(differs) as Field[]).filter((field) => differs[field]);
}

/** Only the changed fields. `files` and `metadata` replace the whole set, so each goes as a whole. */
export function updateInput(form: Form, start: Form): UpdateStashInput {
  const input: UpdateStashInput = {};
  for (const field of fieldsChanged(form, start)) {
    if (field === 'files') input.files = form.files.filter(filled).map(fileInput);
    else if (field === 'links') input.links = linkInputs(form.links);
    else if (field === 'state') input.state = form.state.trim();
    else if (field === 'metadata') input.metadata = entriesToMetadata(form.metadata);
    else if (field === 'tags') input.tags = form.tags;
    else input[field] = form[field];
  }
  // The state is stored among the metadata and would go with the old set.
  if (input.metadata && !('state' in input.metadata)) input.state = form.state.trim();
  return input;
}

/** State and links alone are notes beside the text: the server writes no version for them. */
export const makesVersion = (fields: readonly Field[]): boolean =>
  fields.some((field) => field !== 'state' && field !== 'links');

export function createInput(form: Form, name: string): CreateStashInput {
  return {
    name,
    description: form.description,
    tags: form.tags,
    metadata: entriesToMetadata(form.metadata),
    ...(form.state.trim() && { state: form.state.trim() }),
    ...(form.links.length > 0 && { links: linkInputs(form.links) }),
    files: form.files.filter(filled).map(fileInput),
  };
}

// === What stands in the way of saving ===

export const twiceNamed = (files: readonly Row[]): ReadonlySet<string> => {
  const names = files.map((row) => row.filename.trim()).filter(Boolean);
  return new Set(names.filter((name, i) => names.indexOf(name) !== i));
};

const CONTROL = /[\p{Cc}]/u;

/** Why the server would refuse this name, or ''. */
export function wrongName(filename: string): string {
  const name = filename.trim();
  if (!name) return 'The file needs a name';
  if (name.length > MAX_FILENAME) return `A file name has at most ${MAX_FILENAME} characters`;
  if (/[/\\]/.test(name) || name.includes('..') || CONTROL.test(name)) {
    return `"${name}": a file name has no slash and no ".."`;
  }
  return '';
}

/** What is wrong with the name of a file among the others, or ''. */
export const wrongAmong = (files: readonly Row[], row: Row): string =>
  twiceNamed(files).has(row.filename.trim()) ? 'Two files have this name' : wrongName(row.filename);

export interface Problem {
  text: string;
  /** The file it is about. */
  row?: number;
}

/** The first thing the server would refuse, in words that name it. */
export function problemOf(form: Form): Problem | null {
  const files = form.files.filter(filled);
  if (files.length === 0) return { text: 'A stash needs at least one file' };
  const twice = twiceNamed(files);
  for (const row of files) {
    const name = row.filename.trim();
    const wrong = wrongName(row.filename);
    if (wrong) return { text: wrong, row: row.id };
    if (twice.has(name)) return { text: `Two files are named "${name}"`, row: row.id };
    if (row.content.length > MAX_CONTENT) {
      const size = formatBytes(row.content.length);
      const as = row.encoding === 'base64' ? ' as base64' : '';
      return {
        text: `"${name}" is ${size}${as}, a file has at most ${formatBytes(MAX_CONTENT)}`,
        row: row.id,
      };
    }
  }
  if (form.description.length > MAX_DESCRIPTION) {
    return {
      text: `The description has more than ${count(MAX_DESCRIPTION)} characters`,
    };
  }
  return null;
}
