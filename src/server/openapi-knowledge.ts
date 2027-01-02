/**
 * The parts of the OpenAPI spec that came with #860: state, links, ties,
 * changes, overview, and the version routes. `openapi.ts` merges them in.
 */
import {
  answer,
  count,
  date,
  error,
  flag,
  FLAG_PARAM,
  list,
  needs,
  object,
  orNull,
  query,
  ref,
  SEARCH_ERRORS,
  STASH_ERRORS,
  text,
} from './openapi-parts';
import type { Paths, Schema } from './openapi-parts';
import { AUTO, AUTO_DAYS, MAP_TIMES } from '../map-days';
import { LINK_KINDS, MAX_LINKS } from './knowledge/link-store';
import { LIST_SORTS, MAX_FOUND_PAGE } from './stores/list-query';
import { MAX_OVERVIEW_DAYS, MAX_STATE_LENGTH } from './validation';

const SIGN = 'Short name: what differs from the other names in the store';
const SINCE = 'ISO 8601 date, or `seen` for what the store was last marked as seen until';

/** For every route below `/api/stashes/{id}`. */
export const STASH_ID_PARAM = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string' },
  description:
    'Stash ID, or its first characters (at least 8) when only one stash starts with them',
};

export const STATE_INPUT = {
  type: 'string',
  maxLength: MAX_STATE_LENGTH,
  description:
    'One sentence on what is true now, with the value that matters. Kept in `metadata.state` and wins over it; an empty string removes it, new `metadata` without a `state` key do not.',
};
export const LINKS_INPUT = {
  type: 'array',
  maxItems: MAX_LINKS,
  items: { $ref: '#/components/schemas/LinkInput' },
  description:
    'Links to other stashes. Replaces the whole set, like tags. An unknown target is a 400 that names it, and so is a stash that already replaces this one under `replaces`.',
};
export const NOTES_RULE =
  '`state`, `links`, `archived` and `backup_enabled` without a content field make no new version: `version`, `updated_at` and the file dates stay. Only a `state` that replaces or removes a `metadata.state` that no `state` wrote makes one, so that yours stays in the history.';

export const LIST_PARAMS = [
  query(
    'ids',
    text(),
    'Only these stashes: up to 100 IDs, full or short, separated by commas. Unknown ones are left out; an ambiguous one is a 400.',
  ),
  query('ended', FLAG_PARAM, 'Archived, replaced by another stash, or named so (`[archived]`, …)'),
  query('since', text(), `${SINCE}. Items changed since then carry \`change\`.`),
  query('changed', FLAG_PARAM, 'Only items changed since `since` (default `seen`), or the others'),
  query(
    'sort',
    { type: 'string', enum: [...LIST_SORTS], default: 'updated' },
    '`changed` is `changed_at`; `updated` also moves with a new name or new tags. `sign` is the short name. Names sort without regard to case and with numbers in order.',
  ),
  query(
    'dir',
    { type: 'string', enum: ['asc', 'desc'] },
    'Default `asc` for `name` and `sign`, else `desc`',
  ),
  query(
    'after',
    text(),
    '`next` of the page before, instead of `page`: while others write, only a stash whose own place in the order moves can be missed or repeated',
  ),
];
export const LIST_RULE = `Any of \`ids\`, \`ended\`, \`since\`, \`changed\`, \`sort\`, \`dir\` and \`after\` adds the fields of \`StashExtras\` to every item and \`next\` to the list, with at most ${MAX_FOUND_PAGE} items per page. Without them the answer is the plain list. Of these, a search takes \`since\` only.`;

const MATCH: Schema = {
  type: 'string',
  enum: ['all', 'any'],
  description:
    'Search only. `any`: no stash holds every word, these hold at least one. Absent without a searchable word.',
};

export const LIST_ANSWER = {
  next: orNull(text('For `after`; null on the last page. Only with the parameters above.')),
  since: date('The date behind `since` or `changed`; only with them'),
  match: MATCH,
  rows: list(
    ref('AnswerRow'),
    'Search only, first page: up to two table rows that answer it. Absent without any.',
  ),
};

/** Of the map of a time. */
const mapWindow = {
  days: count(`As asked for; ${AUTO_DAYS} for \`${AUTO}\``),
  from: date('Start of that time'),
  inside: count(`Running stashes that changed since then; for \`${AUTO}\` all it holds`),
  older: count(`Only for \`${AUTO}\`: those of \`inside\` that changed before \`from\``),
};
const byId = (additionalProperties: Schema, description: string): Schema => ({
  ...{ type: 'object', additionalProperties, description },
});

export const knowledgeSchemas: Record<string, Schema> = {
  LinkInput: {
    ...object({
      to: text('Stash ID, full or short'),
      as: { type: 'string', enum: [...LINK_KINDS] },
    }),
    required: ['to', 'as'],
  },
  StashLink: object({
    to: text('Full stash ID'),
    as: { type: 'string', enum: [...LINK_KINDS] },
    name: text('Name of the target'),
  }),
  SearchPlace: object(
    {
      file: text(),
      line: count('1-based line in the stored file'),
      heading: text('The heading it stands under'),
      text: text('The line itself, shortened around the match'),
    },
    'A line of a file that answers a search',
  ),
  Tie: object(
    {
      id: text(),
      name: text(),
      sign: text(SIGN),
      why: text('Why the two belong together, such as "part of" or "both on keycloak"'),
      weight: { type: 'number', description: '0 to 1; a link set by an agent is 1' },
      by: { type: 'string', enum: ['agent', 'text'] },
      ended: flag(),
      state: text(),
      updated: date('Newest change of one of its files'),
      changed: flag('Changed since "seen until"'),
    },
    'A related stash, seen from the stash that was asked for',
  ),
  CheckRow: object(
    {
      id: text(),
      name: text(),
      says: text('The version found there'),
      file: text(),
      line: count(),
    },
    'Another stash that names a lower version of something just written. A hint to look at, not a finding: it may be about a second installation.',
  ),
  WrittenStash: {
    description: 'The stash as stored. `related` and `check` come only when a version was written.',
    allOf: [
      ref('Stash'),
      object({ related: list(ref('Tie'), 'At most 5'), check: list(ref('CheckRow')) }),
    ],
  },
  BelongsTo: object(
    { id: text(), sign: text(SIGN), why: text() },
    'The stash another one hangs on, with the reason',
  ),
  ChangedStash: object(
    {
      id: text(),
      name: text(),
      sign: text(SIGN),
      kind: { type: 'string', enum: ['new', 'changed'] },
      at: date('Newest change of one of its files'),
      from: orNull(count('Version at the date; null for a new stash or when unknown')),
      to: count('Current version'),
      values: list(
        object({ label: text(), old: text(), now: text() }),
        'At most 3 values that differ',
      ),
      more: count('Changed values beyond `values`'),
      state: text(),
      main: orNull(text('ID of the main stash it belongs to')),
      file: text('Place of the first change'),
      line: count('Absent when nothing of the file can be shown, such as an attachment'),
      removed: list(text(), 'Names of the files that are gone; absent without any'),
    },
    'What changed in a stash since a date',
  ),
  StashExtras: object({
    sign: text(SIGN),
    state: text('What is true now'),
    state_by: {
      type: 'string',
      enum: ['agent', 'page', ''],
      description: 'Written by an agent, or the first sentence of the page',
    },
    changed_at: date('When one of its files last changed or went'),
    reads: count('Reads by agents, through REST or MCP; those of the web GUI do not count'),
    ended: flag('Archived, replaced by another stash, or named so'),
    belongs: orNull(ref('BelongsTo')),
    change: ref('ChangedStash'),
  }),
  AnswerRow: object(
    {
      id: text(),
      name: text(),
      sign: text(SIGN),
      file: text(),
      line: count('1-based line in the stored file'),
      section: text('The heading it stands under'),
      head: list(text(), 'Column names'),
      cells: list(text()),
      updated: date(),
      ended: flag(),
    },
    'A row of a Markdown table that answers a search',
  ),
  StashContext: object({
    ready: flag(
      'False while the index is being built; then `related` and `belongs` may lack something, and an empty list does not mean that nothing belongs to the stash',
    ),
    related: list(ref('Tie'), 'At most 18, running ones first'),
    total: count('Number of ties before `related` was cut'),
    belongs: orNull(ref('BelongsTo')),
    changed: orNull(ref('ChangedStash')),
  }),
  Overview: object({
    ready: flag(
      'False while the index is being built; then only totals, changes and tags are filled',
    ),
    as_of: date('Moment of this answer; send it as `until` to `PUT /api/seen`'),
    since: date('What `changed` counts from'),
    total: count(),
    ended: count(),
    changed: list(ref('ChangedStash')),
    changed_total: count(),
    window: orNull(
      object(
        mapWindow,
        'With `days`: then `mains`, `lines` and `loose` hold only stashes that changed since `from`, or those that `auto` holds. All other fields are about the whole store. Null without `days`.',
      ),
    ),
    mains: list(
      object({
        id: text(),
        name: text(),
        sign: text(SIGN),
        cell: count('Place on the map: 0 to 19, row by row on 5 columns'),
        size: count('1 to 3'),
        state: text(),
        state_by: { type: 'string', enum: ['agent', 'page', ''] },
        updated: date(),
        leaves: list(
          object({ id: text(), sign: text(SIGN), name: text(), why: text() }),
          'Running stashes that hang on it, at most 5',
        ),
        more: count('Running ones beyond `leaves`'),
        ended: count('Ended ones that hang on it'),
      }),
      'The main stashes, at most 20',
    ),
    lines: list(ref('MapLine'), 'Ties between main stashes'),
    loose: object(
      { items: list(object({ id: text(), sign: text(SIGN), name: text() })), more: count() },
      'Running stashes that hang on no main stash',
    ),
    tags: list(object({ tag: text(), count: count() }), 'The most used ones'),
  }),
  MapLine: object({
    a: text(),
    b: text(),
    weight: { type: 'number' },
    why: text('Read from `a`'),
    why_back: text('Read from `b`'),
  }),
  MapLevels: object(
    {
      ready: flag('As in `Overview`; while it is false `levels` is empty'),
      match: MATCH,
      as_of: date('Moment these maps were worked out, at most a minute ago'),
      since: date('What `changed` counts from'),
      total: count(),
      ended: count(),
      changed: list(ref('ChangedStash')),
      changed_total: count(),
      names: byId(object({ sign: text(SIGN), name: text() }), 'Every stash named in `levels`'),
      signs: byId(
        object({
          state: text(),
          state_by: { type: 'string', enum: ['agent', 'page', ''] },
          updated: date(),
        }),
        'What each main stash says',
      ),
      levels: list(
        object({
          window: orNull(object(mapWindow, 'Null for the map of the whole store')),
          mains: list(
            object({
              id: text(),
              cell: count(),
              size: count(),
              leaves: list(object({ id: text(), why: text() })),
              more: count(),
              ended: count(),
            }),
          ),
          lines: list(ref('MapLine')),
          loose: object({ items: list(text()), more: count() }),
          homes: byId(text(), 'The main stash a changed one hangs on at this level'),
        }),
        `All time first, then these times: ${MAP_TIMES.join(', ')} (days)`,
      ),
    },
    'The answers of `GET /api/overview` for a row of times, with each stash described once; with `search` all of it, the totals too, about the hits alone',
  ),
  Activity: object({
    since: date(),
    days: list(object({ day: text(), reads: count(), writes: count() })),
    clients: list(
      object({
        name: text('Label of the token, else what the caller names itself'),
        via: { type: 'string', enum: ['mcp', 'api', 'ui'] },
        reads: count(),
        writes: count(),
      }),
    ),
    top: list(
      object({ id: text(), sign: text(SIGN), reads: count() }),
      'The stashes agents read most; reads in the web GUI do not count',
    ),
  }),
  Seen: object({
    until: orNull(date('What was set; null while nothing is')),
    since: date('What "changed" counts from: `until`, else the last 7 days'),
  }),
  StoreHints: object({
    with_state: count('Stashes whose state an agent wrote'),
    named_ended: list(
      object({ id: text(), name: text() }),
      'Stashes named as ended that are not archived',
    ),
    similar_tags: list(
      list(object({ tag: text(), count: count() })),
      'Groups of tags that differ only in case, separators or a plural s',
    ),
  }),
  StashVersionListItem: object({
    id: text(),
    stash_id: text(),
    name: text(),
    description: text(),
    version: count(),
    created_by: text('Who wrote the next version; see `written_by`'),
    created_at: date('When this version was replaced; for version 1 and the live one, its start'),
    started_at: orNull(date('When this version began; null when unknown')),
    written_by: orNull(text('Who wrote this version (`api`, `mcp`, `ui`, …); null when unknown')),
    file_count: count(),
    total_size: count(),
  }),
  StashVersion: object({
    id: text(),
    stash_id: text(),
    name: text(),
    description: text(),
    tags: list(text()),
    metadata: { type: 'object', additionalProperties: true },
    version: count(),
    created_by: text(),
    created_at: date(),
    files: list(
      object({
        filename: text(),
        content: text(),
        language: text(),
        sort_order: count(),
        attachment: flag(),
        encoding: text(),
      }),
    ),
  }),
};

const versionParam = { name: 'version', in: 'path', required: true, schema: { type: 'integer' } };

export const knowledgePaths: Paths = {
  '/api/overview': {
    get: needs('read', {
      tags: ['Stashes'],
      summary: 'Get the overview: main stashes, their ties, what changed',
      parameters: [
        query(
          'days',
          {
            oneOf: [
              { type: 'integer', minimum: 1, maximum: MAX_OVERVIEW_DAYS },
              { type: 'string', enum: [AUTO] },
            ],
          },
          'Only stashes whose content changed in the last so many days. A main stash of a longer time stays, in its `cell`, until its last change lies before the time; only `auto` also takes some away, to make room for the recent ones, and times shorter than 365 days go on from there. `auto`: what changed last comes first, then what is tied to it, then the rest of the last year, filled up with older ones while that is little. Omitted: the map of the whole store',
        ),
        query('since', text(), `${SINCE} (default)`),
      ],
      responses: {
        200: answer('Overview', ref('Overview')),
        400: error(
          '`since` is not a date, or `days` neither a whole number in its range nor `auto`',
        ),
      },
    }),
  },
  '/api/overview/levels': {
    get: needs('read', {
      tags: ['Stashes'],
      summary: 'Get the map at every time the web GUI zooms through',
      description:
        'For a client that moves through time without asking at each step. An agent is served better by one `GET /api/overview`. With `search` the maps hold the hits of that search alone, and how well a stash matches counts for its place among the main stashes.',
      parameters: [
        query(
          'search',
          text(),
          'Only the hits that `GET /api/stashes` lists for this `search`, archived ones included',
        ),
        query('tag', text(), 'Of those only the ones with this tag; needs `search`'),
      ],
      responses: {
        200: answer('The maps', ref('MapLevels')),
        400: error('`tag` without `search`'),
        ...SEARCH_ERRORS,
      },
    }),
  },
  '/api/seen': {
    get: needs('read', {
      tags: ['Stashes'],
      summary: 'Get the date up to which changes have been seen',
      description: 'One value for the whole store.',
      responses: { 200: answer('Seen until', ref('Seen')) },
    }),
    put: needs('write', {
      tags: ['Stashes'],
      summary: 'Mark changes as seen',
      description: 'Send `as_of` of the overview that was looked at.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { ...object({ until: orNull(date('null removes it')) }), required: ['until'] },
          },
        },
      },
      responses: {
        200: answer('The new date and the one before, which undoes it', {
          allOf: [ref('Seen'), object({ previous: orNull(date()) })],
        }),
        400: error('Not a date, or one in the future'),
      },
    }),
  },
  '/api/stashes/activity': {
    get: needs('read', {
      tags: ['Stashes'],
      summary: 'Reads and writes by day, caller and stash',
      parameters: [
        query('days', { type: 'integer', default: 30, maximum: 90 }, 'Days back, today included'),
      ],
      responses: { 200: answer('Activity', ref('Activity')) },
    }),
  },
  '/api/stashes/{id}/related': {
    get: needs('read', {
      tags: ['Stashes'],
      summary: 'What belongs to a stash and why',
      parameters: [STASH_ID_PARAM],
      responses: { 200: answer('Related stashes', ref('StashContext')), ...STASH_ERRORS },
    }),
  },
  '/api/stashes/{id}/versions': {
    get: needs('read', {
      tags: ['Stashes'],
      summary: 'List the versions of a stash, newest first',
      parameters: [
        STASH_ID_PARAM,
        query('limit', { type: 'integer' }, 'Omitted: all'),
        query('offset', { type: 'integer', default: 0 }, 'Versions to skip'),
      ],
      responses: { 200: answer('Versions', list(ref('StashVersionListItem'))), ...STASH_ERRORS },
    }),
  },
  '/api/stashes/{id}/versions/{version}': {
    get: needs('read', {
      tags: ['Stashes'],
      summary: 'Get one version with its files',
      parameters: [STASH_ID_PARAM, versionParam],
      responses: { 200: answer('Version', ref('StashVersion')), ...STASH_ERRORS },
    }),
  },
  '/api/stashes/{id}/versions/diff': {
    get: needs('read', {
      tags: ['Stashes'],
      summary: 'Get two versions to compare',
      parameters: [
        STASH_ID_PARAM,
        { ...query('v1', { type: 'integer' }, 'Version number'), required: true },
        { ...query('v2', { type: 'integer' }, 'Version number'), required: true },
      ],
      responses: {
        200: answer('Both versions', object({ v1: ref('StashVersion'), v2: ref('StashVersion') })),
        ...STASH_ERRORS,
      },
    }),
  },
  '/api/stashes/{id}/versions/{version}/restore': {
    post: needs('write', {
      tags: ['Stashes'],
      summary: 'Restore a version',
      description: 'Writes a new version with the old content.',
      parameters: [STASH_ID_PARAM, versionParam],
      responses: { 200: answer('The stash as it is now', ref('Stash')), ...STASH_ERRORS },
    }),
  },
};
