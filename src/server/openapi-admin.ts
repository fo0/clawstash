/** The admin routes of the OpenAPI document: login, session, export, import. */
import {
  answer,
  BEARER,
  BODY_ERRORS,
  count,
  date,
  error,
  flag,
  list,
  needs,
  object,
  open,
  orNull,
  ref,
  text,
  tokenOptional,
  TOO_MANY_ATTEMPTS,
  UNAUTHORIZED,
} from './openapi-parts';
import type { Paths, Schema } from './openapi-parts';
import { MAX_IMPORT_SIZE } from './validation';

export const adminSchemas: Record<string, Schema> = {
  ImportResult: object({
    success: flag(),
    message: text(),
    imported: object({
      stashes: count(),
      files: count(),
      versions: count(),
      versionFiles: count(),
      links: count(),
      places: count('Places on the map'),
      skipped: object(
        { links: count(), places: count() },
        'Rows that could not be kept, such as a link to a stash that is not in the file',
      ),
    }),
  }),
};

export const adminPaths: Paths = {
  '/api/admin/auth': {
    post: open({
      tags: ['System'],
      summary: 'Log in with the admin password',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { ...object({ password: text() }), required: ['password'] },
          },
        },
      },
      responses: {
        200: answer(
          'A session',
          object({
            token: text('To send as Bearer token; empty when the server has no password'),
            expiresAt: orNull(date('null: it does not expire')),
            message: text('Only when the server has no password'),
          }),
        ),
        400: error('No password sent'),
        401: error('Wrong password'),
        408: error('The body did not arrive within 5 seconds'),
        413: error('Body above 16 KB'),
        429: TOO_MANY_ATTEMPTS,
      },
    }),
  },
  '/api/admin/logout': {
    // Not `needs`: it takes a session only, and answers 401 to everything else.
    post: {
      tags: ['System'],
      summary: 'End the session sent as Bearer token',
      security: [BEARER],
      responses: {
        200: answer('Logged out', object({ success: flag(), message: text() })),
        401: UNAUTHORIZED,
        429: TOO_MANY_ATTEMPTS,
      },
    },
  },
  '/api/admin/session': {
    get: tokenOptional({
      tags: ['System'],
      summary: 'Check the token sent, and whether one is needed',
      responses: {
        200: answer(
          'Without a valid token only the first two fields',
          object({
            authenticated: flag(),
            authRequired: flag('False when the server has no password'),
            source: { type: 'string', enum: ['open', 'admin_session', 'api_token'] },
            scopes: list(text()),
            expiresAt: orNull(date('null: it does not expire')),
          }),
        ),
        429: TOO_MANY_ATTEMPTS,
      },
    }),
  },
  '/api/admin/export': {
    get: needs('admin', {
      tags: ['System'],
      summary: 'Export all data as ZIP',
      responses: {
        200: {
          description: 'ZIP file',
          content: { 'application/zip': { schema: { type: 'string', format: 'binary' } } },
        },
        500: error('The export failed'),
      },
    }),
  },
  '/api/admin/import': {
    post: needs('admin', {
      tags: ['System'],
      summary: 'Replace all data with an exported ZIP',
      description: 'All stashes in the store are replaced.',
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: {
              ...object({ file: { type: 'string', format: 'binary' } }),
              required: ['file'],
            },
          },
        },
      },
      responses: {
        200: answer('What was imported', ref('ImportResult')),
        400: error('Not a valid export'),
        411: error('No `Content-Length` sent'),
        413: error(`Larger than ${MAX_IMPORT_SIZE / 1024 / 1024} MB`),
        503: BODY_ERRORS[503],
      },
    }),
  },
};
