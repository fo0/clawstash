/** What the parts of the OpenAPI document are built from. */
import type { TokenScope } from './db';
import { MAX_REQUEST_SIZE } from './validation';

export type Schema = Record<string, unknown>;

export const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
export const list = (items: Schema, description?: string): Schema => ({
  type: 'array',
  items,
  ...(description && { description }),
});
export const text = (description?: string): Schema => ({
  type: 'string',
  ...(description && { description }),
});
export const date = (description?: string): Schema => ({
  ...text(description),
  format: 'date-time',
});
export const count = (description?: string): Schema => ({
  type: 'integer',
  ...(description && { description }),
});
export const flag = (description?: string): Schema => ({
  type: 'boolean',
  ...(description && { description }),
});
export const orNull = (schema: Schema): Schema =>
  '$ref' in schema
    ? { type: 'object', nullable: true, allOf: [schema] }
    : { ...schema, nullable: true };
export const object = (properties: Record<string, Schema>, description?: string): Schema => ({
  type: 'object',
  ...(description && { description }),
  properties,
});

export const FLAG_PARAM = { type: 'string', enum: ['true', 'false'] };
export const query = (name: string, schema: Schema, description: string) => ({
  name,
  in: 'query',
  schema,
  description,
});

export const answer = (description: string, schema: Schema) => ({
  description,
  content: { 'application/json': { schema } },
});
export const error = (description: string) => answer(description, ref('Error'));

/** Answers that many routes share, as `components.responses`. */
export const sharedResponses = {
  Unauthorized: error('No token sent'),
  Forbidden: error('The token is unknown, expired or lacks the scope'),
  BadStashRequest: error(
    'An ID that several stashes start with, or another value that cannot be used',
  ),
  StashNotFound: error('No such stash, file or version'),
  TooLarge: error(
    `The request has more than ${MAX_REQUEST_SIZE / 1024 / 1024} MB, all files of the stash together`,
  ),
  Busy: error(
    'Other large requests are being read; `Retry-After` says how many seconds to wait. Only for one above 10 MB',
  ),
  SearchesBusy: error(
    'Too many searches wait already; `Retry-After` says how many seconds to wait. Only with `search`',
  ),
  TooManyAttempts: error('Too many attempts; `Retry-After` says how many seconds to wait'),
};
const shared = (name: keyof typeof sharedResponses) => ({ $ref: `#/components/responses/${name}` });
export const UNAUTHORIZED = shared('Unauthorized');
export const TOO_MANY_ATTEMPTS = shared('TooManyAttempts');
export const STASH_ERRORS = { 400: shared('BadStashRequest'), 404: shared('StashNotFound') };
export const BODY_ERRORS = { 413: shared('TooLarge'), 503: shared('Busy') };
export const SEARCH_ERRORS = { 503: shared('SearchesBusy') };

interface Described {
  tags: string[];
  summary: string;
  description?: string;
  parameters?: object[];
  requestBody?: object;
  responses: Record<number, object>;
}
/** `security` is not optional: a route cannot leave open who may call it. */
export interface Operation extends Described {
  security: Record<string, string[]>[];
}
export type Paths = Record<
  string,
  Partial<Record<'get' | 'post' | 'put' | 'patch' | 'delete', Operation>>
>;

export const BEARER = { bearerAuth: [] };

/** A route behind `checkScope` or `checkAdmin`. */
export function needs(scope: Exclude<TokenScope, 'mcp'>, operation: Described): Operation {
  const rule = `Requires ${scope} scope.`;
  return {
    ...operation,
    description: operation.description ? `${rule} ${operation.description}` : rule,
    security: [BEARER],
    responses: { ...operation.responses, 401: UNAUTHORIZED, 403: shared('Forbidden') },
  };
}

/** A route that answers everybody the same. */
export const open = (operation: Described): Operation => ({ ...operation, security: [] });

/** A route that answers everybody, but says more, or something about the token, with one. */
export const tokenOptional = (operation: Described): Operation => ({
  ...operation,
  security: [BEARER, {}],
});
