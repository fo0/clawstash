import { CLAWSTASH_PURPOSE_PLAIN } from './shared-text';
import {
  FILE_ATTACHMENT_DESCRIPTION,
  FILE_ENCODINGS,
  FILE_ENCODING_DESCRIPTION,
  FILE_SIZE_DESCRIPTION,
  FILE_UPDATED_AT_DESCRIPTION,
} from './file-encoding';
import {
  knowledgePaths,
  knowledgeSchemas,
  LINKS_INPUT,
  LIST_ANSWER,
  LIST_PARAMS,
  LIST_RULE,
  NOTES_RULE,
  STASH_ID_PARAM,
  STATE_INPUT,
} from './openapi-knowledge';
import { adminPaths, adminSchemas } from './openapi-admin';
import {
  BODY_ERRORS,
  error,
  FLAG_PARAM,
  needs,
  open,
  query,
  SEARCH_ERRORS,
  STASH_ERRORS,
  sharedResponses,
  tokenOptional,
  TOO_MANY_ATTEMPTS,
  answer,
  ref,
  count,
  list,
  object,
  text,
} from './openapi-parts';
import type { Paths } from './openapi-parts';
import { MAX_TOKEN_EXPIRY_DAYS } from './validation';

export interface OpenApiSpec {
  openapi: string;
  info: { title: string; description: string; version: string };
  servers: Array<{ url: string; description: string }>;
  components: {
    securitySchemes: Record<string, unknown>;
    responses: Record<string, object>;
    schemas: Record<string, Record<string, unknown>>;
  };
  paths: Paths;
  tags: Array<{ name: string; description: string }>;
}

const TOKEN_EXPIRES_AT_DESCRIPTION =
  'When the token stops being accepted; null = it never expires. An expired token stays listed until it is deleted.';

/** A file as a write takes it. */
const FILE_INPUT = {
  type: 'object',
  required: ['filename', 'content'],
  properties: {
    filename: { type: 'string' },
    content: { type: 'string' },
    language: { type: 'string' },
    attachment: {
      type: 'boolean',
      description: FILE_ATTACHMENT_DESCRIPTION,
    },
    encoding: {
      type: 'string',
      enum: [...FILE_ENCODINGS],
      default: 'utf8',
      description: FILE_ENCODING_DESCRIPTION,
    },
  },
};

let specCache: { key: string; value: OpenApiSpec } | null = null;

export function getOpenApiSpec(baseUrl: string): OpenApiSpec {
  if (specCache?.key === baseUrl) return specCache.value;

  const spec: OpenApiSpec = {
    openapi: '3.0.3',
    info: {
      title: 'ClawStash API',
      description: CLAWSTASH_PURPOSE_PLAIN,
      version: '1.0.0',
    },
    servers: [{ url: baseUrl, description: 'Current server' }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description:
            'API token (cs_...) or admin session (csa_...). Not needed while the server has no admin password.',
        },
      },
      responses: sharedResponses,
      schemas: {
        ...knowledgeSchemas,
        ...adminSchemas,
        StashFile: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            stash_id: { type: 'string', format: 'uuid' },
            filename: { type: 'string' },
            content: {
              type: 'string',
              description: 'File content: text, or standard base64 when `encoding` is "base64"',
            },
            language: { type: 'string' },
            sort_order: { type: 'integer' },
            attachment: { type: 'boolean', description: FILE_ATTACHMENT_DESCRIPTION },
            encoding: {
              type: 'string',
              enum: [...FILE_ENCODINGS],
              description: FILE_ENCODING_DESCRIPTION,
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              readOnly: true,
              description: FILE_UPDATED_AT_DESCRIPTION,
            },
          },
        },
        Stash: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            name: { type: 'string', description: 'Short name/title' },
            description: { type: 'string', description: 'Longer description for AI context' },
            tags: { type: 'array', items: { type: 'string' } },
            metadata: { type: 'object', additionalProperties: true },
            version: {
              type: 'integer',
              description: 'Current version number (1-based, incremented on each update)',
            },
            archived: {
              type: 'boolean',
              description: 'Whether the stash is archived (hidden from default listings)',
            },
            backup_enabled: {
              type: 'boolean',
              description: 'Whether the stash is included in the GitHub backup (default true)',
            },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
            state: {
              type: 'string',
              description:
                'What is true now, as an agent wrote it (`metadata.state`); absent without one',
            },
            links: {
              type: 'array',
              items: { $ref: '#/components/schemas/StashLink' },
              description: 'Links set by an agent; absent without any. Not versioned.',
            },
            files: { type: 'array', items: { $ref: '#/components/schemas/StashFile' } },
          },
        },
        StashListItem: {
          type: 'object',
          description:
            'Summary of a stash (no metadata or file content). When returned from a search query, includes additional `relevance`, `snippets` and `places` fields.',
          properties: {
            id: { type: 'string', format: 'uuid' },
            name: { type: 'string' },
            description: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } },
            version: {
              type: 'integer',
              description: 'Current version number (1-based, incremented on each update)',
            },
            archived: { type: 'boolean', description: 'Whether the stash is archived' },
            backup_enabled: {
              type: 'boolean',
              description: 'Whether the stash is included in the GitHub backup',
            },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
            total_size: {
              type: 'integer',
              description: 'Total size of all files (sum of the per-file `size`)',
            },
            files: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  filename: { type: 'string' },
                  language: { type: 'string' },
                  size: { type: 'integer', description: FILE_SIZE_DESCRIPTION },
                  attachment: { type: 'boolean', description: FILE_ATTACHMENT_DESCRIPTION },
                  encoding: {
                    type: 'string',
                    enum: [...FILE_ENCODINGS],
                    description: FILE_ENCODING_DESCRIPTION,
                  },
                  updated_at: {
                    type: 'string',
                    format: 'date-time',
                    description: FILE_UPDATED_AT_DESCRIPTION,
                  },
                },
              },
            },
            relevance: {
              type: 'number',
              description: 'BM25 relevance score (only present in search results)',
            },
            snippets: {
              type: 'object',
              description:
                'Match snippets per-field (only present in search results). Keys: name, description, tags, filenames, file_content. Matched terms wrapped with `**…**`.',
              additionalProperties: { type: 'string' },
            },
            places: {
              type: 'array',
              description:
                'Where the words stand in the files, best first (only present in search results; absent when only name, description, tags or filenames match)',
              items: { $ref: '#/components/schemas/SearchPlace' },
            },
          },
        },
        CreateStashInput: {
          type: 'object',
          required: ['files'],
          properties: {
            name: { type: 'string', description: 'Short name/title' },
            description: { type: 'string', description: 'Longer description' },
            tags: { type: 'array', items: { type: 'string' } },
            metadata: { type: 'object', additionalProperties: true },
            state: STATE_INPUT,
            links: LINKS_INPUT,
            files: {
              type: 'array',
              minItems: 1,
              items: FILE_INPUT,
            },
          },
        },
        UpdateStashInput: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } },
            metadata: { type: 'object', additionalProperties: true },
            state: STATE_INPUT,
            links: LINKS_INPUT,
            archived: {
              type: 'boolean',
              description: 'Set to true to archive or false to unarchive',
            },
            backup_enabled: {
              type: 'boolean',
              description: 'Set to false to exclude the stash from the GitHub backup',
            },
            files: {
              type: 'array',
              items: FILE_INPUT,
            },
          },
        },
        Stats: {
          type: 'object',
          properties: {
            totalStashes: { type: 'integer' },
            totalFiles: { type: 'integer' },
            totalBytes: {
              type: 'integer',
              description: 'Total content size across all stash files, in bytes',
            },
            topLanguages: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  language: { type: 'string' },
                  count: { type: 'integer' },
                },
              },
            },
          },
        },
        TagGraph: {
          type: 'object',
          description: 'Tag relationship graph with nodes (tags) and co-occurrence edges',
          properties: {
            nodes: {
              type: 'array',
              description: 'Tags sorted by usage count (descending)',
              items: {
                type: 'object',
                properties: {
                  tag: { type: 'string', description: 'Tag name' },
                  count: { type: 'integer', description: 'Number of stashes using this tag' },
                },
              },
            },
            edges: {
              type: 'array',
              description: 'Co-occurrence edges between tags that appear on the same stash',
              items: {
                type: 'object',
                properties: {
                  source: { type: 'string', description: 'First tag name' },
                  target: { type: 'string', description: 'Second tag name' },
                  weight: { type: 'integer', description: 'Number of stashes sharing both tags' },
                },
              },
            },
            stash_count: { type: 'integer', description: 'Total number of stashes analyzed' },
            filter: {
              type: 'object',
              description:
                'Present when tag filter was applied. Shows the focus tag and traversal depth used.',
              properties: {
                tag: { type: 'string', description: 'The focus tag that was filtered on' },
                depth: { type: 'integer', description: 'The traversal depth used' },
              },
            },
          },
        },
        StashGraph: object({
          nodes: list({
            ...object(
              {
                id: text('Stash ID, `tag:<name>` or `version:<id>`'),
                type: { type: 'string', enum: ['stash', 'tag', 'version'] },
                label: text(),
              },
              'With more fields by type, such as `tags`, `count` or `version_number`',
            ),
            additionalProperties: true,
          }),
          edges: list(
            object({
              source: text(),
              target: text(),
              type: {
                type: 'string',
                enum: ['has_tag', 'shared_tags', 'version_of', 'temporal_proximity'],
              },
              weight: { type: 'number' },
              metadata: { type: 'object', additionalProperties: true },
            }),
          ),
          time_range: object(
            { min: text(), max: text() },
            'Of `created_at`; empty strings without stashes',
          ),
          total_stashes: count('In the store, before any filter'),
        }),
        AccessLogEntry: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            stash_id: { type: 'string', format: 'uuid' },
            source: { type: 'string', enum: ['api', 'mcp', 'ui'] },
            action: { type: 'string' },
            timestamp: { type: 'string', format: 'date-time' },
            ip: { type: 'string', nullable: true },
            user_agent: { type: 'string', nullable: true },
            client: {
              type: 'string',
              nullable: true,
              description:
                'Label of the API token that called; null for a session, open mode and older rows',
            },
          },
        },
        VersionInfo: {
          type: 'object',
          description: 'Current build info and latest available version from GitHub',
          properties: {
            current: {
              type: 'object',
              nullable: true,
              description:
                'Currently running build. Null when auth is enabled and the caller lacks the `read` scope — the build fingerprint is withheld from anonymous callers.',
              properties: {
                version: {
                  type: 'string',
                  description: 'Date-based build version (e.g. "v20260215-1628")',
                },
                commit_sha: { type: 'string', description: 'Short commit hash of this build' },
                build_date: {
                  type: 'string',
                  format: 'date-time',
                  description: 'Build timestamp (ISO 8601)',
                },
                branch: { type: 'string', description: 'Git branch this was built from' },
              },
            },
            latest: {
              type: 'object',
              nullable: true,
              description: 'Latest commit on the GitHub main branch (null if check failed)',
              properties: {
                commit_sha: {
                  type: 'string',
                  description: 'Short commit hash of the latest commit on main',
                },
                commit_date: {
                  type: 'string',
                  format: 'date-time',
                  description: 'Commit date (ISO 8601)',
                },
                commit_message: { type: 'string', description: 'First line of the commit message' },
              },
            },
            update_available: {
              type: 'boolean',
              description: 'True if the latest commit SHA differs from the current build SHA',
            },
            upgrade: {
              type: 'object',
              nullable: true,
              description:
                'How to bring the instance up to date. Null when the build fingerprint is withheld (auth enabled, caller without `read`). Agents: report `compare_url` and `instructions` to the user — never upgrade an instance on your own.',
              properties: {
                image: {
                  type: 'string',
                  description: 'Published container image (ghcr.io/fo0/clawstash:latest)',
                },
                instructions: {
                  type: 'string',
                  description:
                    'Copy-pasteable upgrade steps: Docker Compose first, plain Node checkout second, then re-check the version',
                },
                compare_url: {
                  type: 'string',
                  nullable: true,
                  description:
                    'GitHub compare view from the running commit to main; null unless an update is available and both commits are known',
                },
                changelog_url: { type: 'string', description: 'CHANGELOG.md on the main branch' },
              },
            },
            github_url: { type: 'string', description: 'GitHub repository URL' },
            checked_at: {
              type: 'string',
              format: 'date-time',
              description: 'Timestamp of the last GitHub check',
            },
          },
        },
        Error: {
          type: 'object',
          properties: {
            error: { type: 'string' },
          },
        },
        BackupSettings: {
          type: 'object',
          description: 'GitHub backup configuration (the token is stored separately, encrypted)',
          required: [
            'enabled',
            'repoOwner',
            'repoName',
            'branch',
            'pathPrefix',
            'intervalMinutes',
            'deleteMode',
            'commitAuthorName',
            'commitAuthorEmail',
            'oauthClientId',
          ],
          properties: {
            enabled: {
              type: 'boolean',
              description: 'Master switch for scheduled + mutation-triggered syncs',
            },
            repoOwner: { type: 'string', description: 'Target repository owner' },
            repoName: { type: 'string', description: 'Target repository name' },
            branch: { type: 'string', description: 'Target branch (default "main")' },
            pathPrefix: {
              type: 'string',
              description: 'Directory prefix inside the repo (default "stashes")',
            },
            intervalMinutes: {
              type: 'integer',
              enum: [0, 5, 15, 60, 360, 1440],
              description: 'Scheduled sync interval; 0 = off',
            },
            deleteMode: {
              type: 'string',
              enum: ['remove', 'keep'],
              description: 'Whether stash deletions remove the mirrored files from the repo',
            },
            commitAuthorName: { type: 'string' },
            commitAuthorEmail: { type: 'string' },
            oauthClientId: {
              type: 'string',
              description: 'GitHub OAuth app client ID used for the device-flow login',
            },
          },
        },
        BackupSettingsResponse: {
          type: 'object',
          properties: {
            settings: { $ref: '#/components/schemas/BackupSettings' },
            connection: {
              type: 'object',
              nullable: true,
              properties: {
                method: { type: 'string', enum: ['oauth', 'pat'] },
                login: { type: 'string', description: 'Connected GitHub account' },
                connectedAt: { type: 'string', format: 'date-time' },
              },
            },
            tokenSet: { type: 'boolean' },
            health: {
              type: 'object',
              properties: {
                consecutiveFailures: { type: 'integer' },
                lastRunAt: { type: 'string', format: 'date-time', nullable: true },
                lastRunStatus: {
                  type: 'string',
                  enum: ['success', 'error', 'skipped'],
                  nullable: true,
                },
                lastError: { type: 'string', nullable: true },
              },
            },
            unhealthy: { type: 'boolean' },
            schedulerActive: { type: 'boolean' },
          },
        },
        BackupRunResult: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              enum: ['success', 'error', 'skipped', 'not_configured'],
              description:
                '`error` also when GitHub refused single stashes; the others are written then, as the counts say',
            },
            message: { type: 'string', description: 'With `error` the reason' },
            synced: { type: 'integer', description: 'Stashes written' },
            removed: { type: 'integer', description: 'Stashes removed' },
            commitSha: {
              type: 'string',
              nullable: true,
              description: 'Newest commit of the run, `null` when the branch has not moved',
            },
          },
        },
      },
    },
    paths: {
      '/api/stashes': {
        get: needs('read', {
          tags: ['Stashes'],
          summary: 'List stashes',
          description: `Retrieve a paginated list of stashes with optional search and tag filters. ${LIST_RULE}`,
          parameters: [
            {
              name: 'search',
              in: 'query',
              schema: { type: 'string' },
              description:
                'Search term (matches name, description, tags, filenames, content). A match in the name ranks highest.',
            },
            { name: 'tag', in: 'query', schema: { type: 'string' }, description: 'Filter by tag' },
            {
              name: 'archived',
              in: 'query',
              schema: { type: 'string', enum: ['true', 'false'] },
              description:
                'Filter by archive status. true = only archived, false = only active. Omit to show all.',
            },
            {
              name: 'page',
              in: 'query',
              schema: { type: 'integer', default: 1 },
              description: 'Page number',
            },
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', default: 50, maximum: 1000 },
              description: 'Results per page (default 20 with `search`)',
            },
            ...LIST_PARAMS,
          ],
          responses: {
            200: {
              description:
                'List of stashes. When `search` query is provided, returns ranked results with `query` and `match`, and `relevance`, `snippets` and `places` on each stash item.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      stashes: {
                        type: 'array',
                        items: {
                          allOf: [
                            { $ref: '#/components/schemas/StashListItem' },
                            { $ref: '#/components/schemas/StashExtras' },
                          ],
                        },
                      },
                      total: { type: 'integer' },
                      query: {
                        type: 'string',
                        description: 'The search as sent (only present when search is used)',
                      },
                      ...LIST_ANSWER,
                    },
                  },
                },
              },
            },
            400: error('A parameter that cannot be used; the message names it'),
            ...SEARCH_ERRORS,
          },
        }),
        post: needs('write', {
          tags: ['Stashes'],
          summary: 'Create a new stash',
          description:
            'Create a new stash with one or more files. Supports tags, metadata, a state and links.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CreateStashInput' },
              },
            },
          },
          responses: {
            201: {
              description: 'Created stash',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/WrittenStash' } },
              },
            },
            400: error('Validation error'),
            ...BODY_ERRORS,
          },
        }),
      },
      '/api/stashes/stats': {
        get: needs('read', {
          tags: ['Stashes'],
          summary: 'Get storage statistics',
          responses: {
            200: {
              description: 'Statistics',
              content: {
                'application/json': {
                  schema: {
                    allOf: [
                      { $ref: '#/components/schemas/Stats' },
                      { $ref: '#/components/schemas/StoreHints' },
                    ],
                  },
                },
              },
            },
          },
        }),
      },
      '/api/stashes/tags': {
        get: needs('read', {
          tags: ['Stashes'],
          summary: 'List all tags with counts',
          parameters: [
            query(
              'include_archived',
              FLAG_PARAM,
              'Count archived stashes too; they are left out by default',
            ),
          ],
          responses: {
            200: {
              description: 'Tag list',
              content: {
                'application/json': {
                  schema: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        tag: { type: 'string' },
                        count: { type: 'integer' },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      },
      '/api/stashes/metadata-keys': {
        get: needs('read', {
          tags: ['Stashes'],
          summary: 'List all metadata keys',
          description: 'Returns all unique metadata keys used across all stashes.',
          responses: {
            200: {
              description: 'Array of metadata key strings',
              content: {
                'application/json': { schema: { type: 'array', items: { type: 'string' } } },
              },
            },
          },
        }),
      },
      '/api/stashes/graph': {
        get: needs('read', {
          tags: ['Stashes'],
          summary: 'Get tag relationship graph',
          description:
            'Returns tags as graph nodes with usage counts, and co-occurrence edges between tags that appear together on the same stash. Supports filtering by focus tag with depth traversal for incremental exploration. Without filters, returns the full graph.',
          parameters: [
            {
              name: 'tag',
              in: 'query',
              schema: { type: 'string' },
              description:
                'Focus tag: only return this tag and its neighbors within the specified depth',
            },
            {
              name: 'depth',
              in: 'query',
              schema: { type: 'integer', default: 1, minimum: 1, maximum: 5 },
              description: 'Traversal depth from the focus tag (only used with tag parameter)',
            },
            {
              name: 'min_weight',
              in: 'query',
              schema: { type: 'integer', minimum: 1 },
              description: 'Minimum edge weight (co-occurrence count) to include',
            },
            {
              name: 'min_count',
              in: 'query',
              schema: { type: 'integer', minimum: 1 },
              description: 'Minimum tag usage count to include nodes',
            },
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', minimum: 1 },
              description: 'Maximum number of tag nodes to return (sorted by count descending)',
            },
          ],
          responses: {
            200: {
              description: 'Tag graph with nodes and edges',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/TagGraph' } },
              },
            },
          },
        }),
      },
      '/api/stashes/graph/stashes': {
        get: needs('read', {
          tags: ['Stashes'],
          summary: 'Get stash relationship graph',
          description:
            'Which stashes share tags or were created at the same time. What their texts say about each other is in `/api/overview` and `/api/stashes/{id}/related`.',
          parameters: [
            query(
              'mode',
              { type: 'string', enum: ['relations', 'timeline', 'versions'], default: 'relations' },
              '`versions` leaves out the edges between stashes created within 24 hours of each other',
            ),
            query(
              'since',
              { type: 'string' },
              'Only stashes created at or after this ISO 8601 date',
            ),
            query('until', { type: 'string' }, 'Only stashes created at or before it'),
            query('tag', { type: 'string' }, 'Only stashes with this tag'),
            query(
              'limit',
              { type: 'integer', default: 200, maximum: 1000 },
              'Stashes, last updated first',
            ),
            query(
              'min_shared_tags',
              { type: 'integer', default: 1 },
              'Tags two stashes need in common for an edge',
            ),
            query('include_versions', FLAG_PARAM, 'Add older versions as nodes'),
            query('include_archived', FLAG_PARAM, 'Add archived stashes'),
          ],
          responses: { 200: answer('Nodes and edges', ref('StashGraph')) },
        }),
      },
      '/api/stashes/{id}': {
        get: needs('read', {
          tags: ['Stashes'],
          summary: 'Get a single stash',
          parameters: [STASH_ID_PARAM],
          responses: {
            200: {
              description: 'Stash details',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Stash' } } },
            },
            ...STASH_ERRORS,
          },
        }),
        patch: needs('write', {
          tags: ['Stashes'],
          summary: 'Update a stash',
          description: `Every update makes a new version, with one exception. ${NOTES_RULE}`,
          parameters: [STASH_ID_PARAM],
          requestBody: {
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UpdateStashInput' } },
            },
          },
          responses: {
            200: {
              description: 'Updated stash',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/WrittenStash' } },
              },
            },
            400: error('Validation error, an ambiguous ID, or a link that does not fit'),
            ...BODY_ERRORS,
            404: error('Not found'),
          },
        }),
        delete: needs('write', {
          tags: ['Stashes'],
          summary: 'Delete a stash',
          parameters: [STASH_ID_PARAM],
          responses: {
            204: { description: 'Deleted' },
            ...STASH_ERRORS,
          },
        }),
      },
      '/api/stashes/{id}/files/{filename}/raw': {
        get: needs('read', {
          tags: ['Stashes'],
          summary: 'Get raw file content',
          description:
            'Text files are served inline as `text/plain; charset=utf-8`. Base64 files (`encoding: "base64"`) are served as their decoded bytes with `Content-Disposition: attachment` and a Content-Type from the extension (png, jpg/jpeg, gif, webp, pdf, zip, gz, tar, json, txt; everything else — SVG included — `application/octet-stream`).',
          parameters: [
            STASH_ID_PARAM,
            { name: 'filename', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: {
            200: {
              description: 'Raw file content (text) or the decoded bytes of a base64 file',
              content: {
                'text/plain': { schema: { type: 'string' } },
                'application/octet-stream': { schema: { type: 'string', format: 'binary' } },
              },
            },
            ...STASH_ERRORS,
          },
        }),
      },
      '/api/stashes/{id}/access-log': {
        get: needs('read', {
          tags: ['Stashes'],
          summary: 'Get access log for a stash',
          parameters: [
            STASH_ID_PARAM,
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', default: 100 },
              description: 'Max entries to return',
            },
          ],
          responses: {
            200: {
              description: 'Access log entries',
              content: {
                'application/json': {
                  schema: { type: 'array', items: { $ref: '#/components/schemas/AccessLogEntry' } },
                },
              },
            },
            ...STASH_ERRORS,
          },
        }),
      },
      ...knowledgePaths,
      ...adminPaths,
      '/api/tokens': {
        get: needs('admin', {
          tags: ['Tokens'],
          summary: 'List API tokens',
          description: 'Returns token metadata (not the token values).',
          responses: {
            200: {
              description: 'Token list',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      tokens: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            id: { type: 'string' },
                            label: { type: 'string' },
                            tokenPrefix: { type: 'string' },
                            scopes: {
                              type: 'array',
                              items: { type: 'string', enum: ['read', 'write', 'admin', 'mcp'] },
                            },
                            createdAt: { type: 'string', format: 'date-time' },
                            expiresAt: {
                              type: 'string',
                              format: 'date-time',
                              nullable: true,
                              description: TOKEN_EXPIRES_AT_DESCRIPTION,
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
        post: needs('admin', {
          tags: ['Tokens'],
          summary: 'Create an API token',
          description:
            'The token value is returned only once. Without expiresInDays the token never expires.',
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    label: {
                      type: 'string',
                      description: 'Token label (e.g. "Monitoring", "Claude Desktop")',
                    },
                    scopes: {
                      type: 'array',
                      items: { type: 'string', enum: ['read', 'write', 'admin', 'mcp'] },
                      description: 'Token scopes',
                    },
                    expiresInDays: {
                      type: 'integer',
                      minimum: 1,
                      maximum: MAX_TOKEN_EXPIRY_DAYS,
                      nullable: true,
                      description:
                        'Optional lifetime in whole days, counted from creation. Omitted or null: the token never expires.',
                    },
                  },
                },
              },
            },
          },
          responses: {
            201: {
              description: 'Created token (token value shown only once)',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      token: {
                        type: 'string',
                        description: 'The full token value (shown only once)',
                      },
                      label: { type: 'string' },
                      scopes: { type: 'array', items: { type: 'string' } },
                      expiresAt: {
                        type: 'string',
                        format: 'date-time',
                        nullable: true,
                        description: TOKEN_EXPIRES_AT_DESCRIPTION,
                      },
                    },
                  },
                },
              },
            },
            400: error('Validation error'),
          },
        }),
      },
      '/api/tokens/{id}': {
        delete: needs('admin', {
          tags: ['Tokens'],
          summary: 'Delete an API token',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            204: { description: 'Deleted' },
            404: error('Not found'),
          },
        }),
      },
      '/api/tokens/validate': {
        post: tokenOptional({
          tags: ['Tokens'],
          summary: 'Validate a token',
          description:
            'Check if the provided Bearer token is valid and return its scopes. An expired token answers like an unknown one: valid false, no scopes.',
          responses: {
            200: {
              description: 'Validation result',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      valid: { type: 'boolean' },
                      scopes: { type: 'array', items: { type: 'string' } },
                    },
                  },
                },
              },
            },
            429: TOO_MANY_ATTEMPTS,
          },
        }),
      },
      '/api/openapi': {
        get: open({
          tags: ['System'],
          summary: 'Get OpenAPI schema',
          responses: {
            200: { description: 'OpenAPI 3.0 schema' },
          },
        }),
      },
      '/api/mcp-spec': {
        get: open({
          tags: ['System'],
          summary: 'Get MCP specification',
          description:
            'Returns a comprehensive MCP specification as markdown text, including tool definitions with JSON Schema, data types, and usage patterns.',
          responses: {
            200: { description: 'MCP specification as text/plain (markdown)' },
          },
        }),
      },
      '/api/mcp-onboarding': {
        get: open({
          tags: ['System'],
          summary: 'MCP onboarding guide for AI self-onboarding',
          description:
            'Returns the full MCP onboarding guide as markdown text. Includes quick start instructions, recommended workflows, and the complete MCP specification with all tool definitions, input schemas, return types, and data types. No authentication required — designed for AI agents to discover and onboard themselves. The equivalent MCP tool is `refresh_tools`.',
          responses: {
            200: { description: 'MCP onboarding guide as text/plain (markdown)' },
          },
        }),
      },
      '/api/version': {
        get: tokenOptional({
          tags: ['System'],
          summary: 'Check current version and available updates',
          description:
            'Returns the running ClawStash build version (date-based), commit SHA, and build date. Compares against the latest commit on the GitHub main branch to detect available updates. Cached for 1 hour. Always answers 200 so uptime probes keep working, but when auth is enabled the build details require the `read` scope: unauthorised callers get `current: null` / `latest: null`, and no GitHub update check is performed on their behalf.',
          responses: {
            200: {
              description: 'Version information',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/VersionInfo' },
                },
              },
            },
          },
        }),
      },
      '/api/health': {
        get: open({
          tags: ['System'],
          summary: 'Health check',
          description:
            'Returns database connection status and basic stash/file counts. No authentication required.',
          responses: {
            200: {
              description: 'Healthy',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', enum: ['ok'] },
                      timestamp: { type: 'string', format: 'date-time' },
                      database: {
                        type: 'object',
                        properties: {
                          connected: { type: 'boolean' },
                          stashes: { type: 'integer' },
                          files: { type: 'integer' },
                        },
                      },
                    },
                  },
                },
              },
            },
            503: {
              description: 'Unhealthy',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', enum: ['error'] },
                      timestamp: { type: 'string', format: 'date-time' },
                      database: {
                        type: 'object',
                        properties: {
                          connected: { type: 'boolean' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      },
      '/api/mcp-tools': {
        get: open({
          tags: ['System'],
          summary: 'List MCP tool summaries',
          description:
            'Returns a JSON array of all available MCP tools with name and short description. Derived from the same source as the MCP server tool definitions.',
          responses: {
            200: {
              description: 'Tool summaries',
              content: {
                'application/json': {
                  schema: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string', description: 'Tool name' },
                        description: {
                          type: 'string',
                          description: 'Short description (first line)',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      },
      '/api/agent-skill': {
        get: open({
          tags: ['System'],
          summary: 'Agent skill (SKILL.md) for AI self-onboarding',
          description:
            'Returns a compact operational guide in Agent Skills format (YAML frontmatter + Markdown): when to store something, the read/write workflow with MCP tools and their REST twins, naming and tagging conventions, the size limits the server enforces, how errors surface, and how to keep the integration healthy (update checks, refreshing tool knowledge). Save it as `SKILL.md` in the agent’s skill directory and re-fetch it after an upgrade. No authentication required. Also exposed as the MCP resource `clawstash://guide/skill`.',
          responses: {
            200: { description: 'SKILL.md as text/markdown' },
          },
        }),
      },
      '/llms.txt': {
        get: open({
          tags: ['System'],
          summary: 'Discovery index for AI agents (llms.txt)',
          description:
            'Plain-text index in the llms.txt convention: one-paragraph purpose, the MCP and REST endpoints, and links to the agent skill, the onboarding guide, the specifications and the status endpoints. Fetch this first when you only know the host. No authentication required.',
          responses: {
            200: { description: 'llms.txt as text/plain (markdown)' },
          },
        }),
      },
      '/api/backup/settings': {
        get: needs('admin', {
          tags: ['Backup'],
          summary: 'Get GitHub backup configuration',
          description:
            'The stored GitHub token is never returned — only a tokenSet flag and the connected account login.',
          responses: {
            200: {
              description: 'Backup configuration, connection and health',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/BackupSettingsResponse' },
                },
              },
            },
          },
        }),
        put: needs('admin', {
          tags: ['Backup'],
          summary: 'Replace GitHub backup configuration',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/BackupSettings' } },
            },
          },
          responses: {
            200: {
              description: 'Updated configuration',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/BackupSettingsResponse' },
                },
              },
            },
            400: error('Validation error'),
          },
        }),
      },
      '/api/backup/token': {
        post: needs('admin', {
          tags: ['Backup'],
          summary: 'Connect GitHub via personal access token',
          description:
            'The token is verified against the GitHub API and stored encrypted at rest; it never appears in any response or log.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['token'],
                  properties: {
                    token: { type: 'string', description: 'GitHub PAT (fine-grained or classic)' },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: 'Connected' },
            400: error('Token rejected'),
            502: error('GitHub could not be reached'),
          },
        }),
        delete: needs('admin', {
          tags: ['Backup'],
          summary: 'Disconnect GitHub (remove stored token)',
          responses: { 200: { description: 'Disconnected' } },
        }),
      },
      '/api/backup/device/start': {
        post: needs('admin', {
          tags: ['Backup'],
          summary: 'Start the GitHub OAuth device-flow login',
          description: 'Returns a user code + verification URI; the device code stays server-side.',
          requestBody: {
            // A JSON body is always required — send `{}` when the client ID
            // is already stored in the settings.
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    clientId: {
                      type: 'string',
                      description:
                        'OAuth app client ID (optional when already stored in the settings)',
                    },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              description: 'Device-flow session started',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      sessionId: { type: 'string' },
                      userCode: { type: 'string' },
                      verificationUri: { type: 'string' },
                      interval: { type: 'integer' },
                      expiresIn: { type: 'integer' },
                    },
                  },
                },
              },
            },
            400: error('No client ID sent or stored, or GitHub refuses it'),
            502: error('GitHub could not be reached'),
          },
        }),
      },
      '/api/backup/device/poll': {
        post: needs('admin', {
          tags: ['Backup'],
          summary: 'Poll a pending device-flow login',
          description:
            'Returns { status: pending | connected | error }; on success the token is stored encrypted server-side.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['sessionId'],
                  properties: { sessionId: { type: 'string', format: 'uuid' } },
                },
              },
            },
          },
          responses: { 200: { description: 'Poll result' }, 400: error('No valid session ID') },
        }),
      },
      '/api/backup/github/repos': {
        get: needs('admin', {
          tags: ['Backup'],
          summary: 'List repositories visible to the connected account',
          responses: {
            200: { description: 'Repository list' },
            400: error('Not connected'),
            502: error('GitHub could not be reached'),
          },
        }),
      },
      '/api/backup/github/branches': {
        get: needs('admin', {
          tags: ['Backup'],
          summary: 'List branches of a candidate target repository',
          parameters: [
            { name: 'owner', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'repo', in: 'query', required: true, schema: { type: 'string' } },
          ],
          responses: {
            200: { description: 'Branch list + default branch' },
            400: error('Invalid parameters or not connected'),
            502: error('GitHub could not be reached'),
          },
        }),
      },
      '/api/backup/sync': {
        post: needs('write', {
          tags: ['Backup'],
          summary: 'Trigger a backup sync now',
          description:
            'Without a stashId everything is backed up; with one the run is scoped to that stash. No-op when nothing changed.',
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    stashId: { type: 'string', description: STASH_ID_PARAM.description },
                    force: {
                      type: 'boolean',
                      description: 'Re-push even when the content is unchanged',
                    },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              description: 'Run result',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/BackupRunResult' } },
              },
            },
            400: error('Backup not configured, or an ambiguous stash ID'),
            404: error('Stash not found'),
          },
        }),
      },
      '/api/backup/status': {
        get: needs('read', {
          tags: ['Backup'],
          summary: 'Backup status and per-stash sync states',
          parameters: [
            {
              name: 'stashId',
              in: 'query',
              schema: { type: 'string' },
              description: `Limit the states list to one stash. ${STASH_ID_PARAM.description}`,
            },
          ],
          responses: { 200: { description: 'Status' }, 400: STASH_ERRORS[400] },
        }),
      },
      '/api/backup/log': {
        get: needs('read', {
          tags: ['Backup'],
          summary: 'Recent backup sync log',
          parameters: [
            {
              name: 'stashId',
              in: 'query',
              schema: { type: 'string' },
              description: STASH_ID_PARAM.description,
            },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
          ],
          responses: { 200: { description: 'Log entries' }, 400: STASH_ERRORS[400] },
        }),
      },
    },
    tags: [
      { name: 'Stashes', description: 'Stash CRUD operations' },
      { name: 'Tokens', description: 'API token management' },
      { name: 'Backup', description: 'GitHub backup configuration and sync' },
      { name: 'System', description: 'System endpoints' },
    ],
  };

  specCache = { key: baseUrl, value: spec };
  return spec;
}
