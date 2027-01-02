# Key Patterns -- clawstash

Detailed pattern descriptions for clawstash internals. CLAUDE.md points here; the index below names the four an agent would otherwise rebuild.

## Index -- the four an agent would otherwise rebuild

- **Database Layer** -- SQLite + WAL, FTS5 search, version history, access log; delegates to `src/server/stores/`. `src/server/db.ts`
- **Knowledge Index** -- what belongs together, what changed, what stands on the map: computed from the texts in the background, read through `db.knowledge` only. `src/server/knowledge/`
- **Spec Architecture (SoT)** -- `tool-defs.ts` + `shared-text.ts` + `agent-guide.ts` feed OpenAPI, MCP spec and the settings areas MCP and REST; every number in them is an import. `src/server/`
- **Error handling** -- try/catch in async route handlers, `useLoad` / `fail()` in the GUI, validation through `formatZodError()`.

## Database Layer (src/server/db.ts)

- Single `ClawStashDB` class encapsulates all database operations
- SQLite with WAL mode for concurrent read performance
- Stash columns: `name` (title), `description` (AI description), `tags` (JSON), `metadata` (JSON), `archived` (INTEGER 0/1)
- JSON columns for tags (array) and metadata (object) stored as TEXT
- Transactions for multi-table operations (stash + files). One that reads before it writes starts with `.immediate()`: the web and the stdio process share the file, and SQLite waits for the write lock only when the transaction has read nothing yet (`db-lock.test.ts`)
- Language auto-detection from file extension
- **FTS5 Full-Text Search**: `stashes_fts` virtual table indexes name, description, tags, filenames, and file content with Porter stemming and unicode61 tokenizer
- `searchStashes(query, options)` returns BM25-ranked results with match snippets (`**highlighted**` markdown); falls back to LIKE search on FTS syntax error. Weights stand in one place, `RANK` in `search-store.ts`: name 8, description and tags 4, filenames 2, content 1; the newest update breaks a tie
- FTS index auto-synced on `createStash()`, `updateStash()`, `deleteStash()`, and `importAllData()` (full rebuild via `rebuildFtsIndex()`)
- `parseQuery()` (`stores/_search-query.ts`) quotes every query word (`"ai.example.com"*`), so FTS5 splits it with the index's own tokenizer and matches the parts as a phrase; no FTS5 operator from user input is active. Prefix matching on the last part (not for one character), at most 50 parts and 2000 characters per query (`MAX_QUERY_LENGTH`, also for the rows that answer a search). All words are searched first (`match: 'all'`); only when no stash holds them all, any of them (`match: 'any'`)
- **Every search of a caller goes through `db.searches`** (`SearchQueue`, `search-queue.ts`): the list and the map over REST, `search_stashes` and `list_stashes` over MCP. One is done after the other, others are served in between, and at most `MAX_WAITING_SEARCHES` (64) wait; one more is a `SearchRefusedError`, which `answerSearch()` turns into a `503` and `register()` into a tool error. Pass `req.signal` (`gone` in `McpAuthContext`): it aborts when the client has closed the connection, and a search that has not begun by then is left out. A new way to search takes the same queue, which belongs to the one database object all routes share
- Search runs synchronously in the one server process, so its work has to stay bounded: `_fts-query.ts` limits how many query words may match at the same place, and `_fts-snippet.ts` builds the snippets in JS with the output of FTS5's `snippet()` (tests compare the two) and a match limit per search. FTS5's own `snippet()` / `highlight()` give no such bound -- do not go back to them. The places of a hit (file, line, heading) come from `_search-places.ts` under a limit of characters read per search. Terms and the part limit come from SQLite's tokenizer through a scratch table (`_fts-tokenizer.ts`)
- `setStashNotes(id, input, by)` changes `state`, `links`, `archived` and `backup_enabled` without a new version; `updateStash()` goes through it when no content field comes in. `stashes.state_written` (migration 17) holds what the last `state` write stored, `stash_versions.state_written` the same for a version, so that a restore brings it back: a `metadata.state` that differs from it is the user's own, and replacing or removing it makes a version first. `version`, `updated_at`, file dates and the FTS index stay; `changed` in its return is the action for the access log
- `listStashes` returns `StashListItem[]` (summary without metadata/file content, includes file sizes and total_size); supports `archived` filter (true/false/undefined)
- `findStashes()` (`stores/list-query.ts`) answers the list as soon as one of the newer parameters is given (`ids`, `ended`, `since`, `changed`, `sort`, `dir`, `after`): extra fields per item, 200 per page at most, paging by cursor. Without them `listStashes` answers as it always did, field for field -- a test compares the answers, so a new field goes into `findStashes`
- A stash ID may be short (from 8 characters): resolve it with `resolveStashId()` at the door (`_helpers.ts`, `register()` of the MCP server), never deeper. More than one match throws `AmbiguousStashIdError`, a `400` or a tool error
- `getStashMeta(id)` returns stash with metadata + file info (filename, language, size) and total_size, without file content
- `getStashFile(stashId, filename)` returns a single file's content by stash ID and filename
- `stashExists(id)` lightweight existence check (SELECT 1, no data loaded)
- `getAllMetadataKeys()` aggregates unique keys across all stashes
- `getTagGraph(options?)` returns tag nodes with counts + co-occurrence edges; supports focus tag with BFS depth traversal, min_weight, min_count, and limit filters
- `access_log` table tracks all read/write access per stash (source: api/mcp/ui; `client`: label of the calling token, migration 15); bounded by `MAX_ACCESS_LOG_ROWS = 20_000` (oldest rows pruned, same `id NOT IN (… ORDER BY … LIMIT n)` shape as `backup_log`). Because it is written on every request the prune is amortised over `ACCESS_LOG_PRUNE_INTERVAL = 500` inserts instead of running per insert, so the table stays ≤ cap + interval. A row that cannot be written because another process holds the write lock is skipped (`logAccess`): a read never fails for its count
- `api_tokens` table stores API tokens (SHA-256 hashed, with scopes, prefix and an optional `expires_at` from migration 14)
- **Version History**: `stash_versions` + `stash_version_files` tables track every version of a stash
- `stashes` table has `version` column (integer, starts at 1, incremented on every update)
- `createStash()` sets `version=1` AND creates a v1 record in `stash_versions` (initial state stored for comparison)
- `updateStash()` snapshots the current state into `stash_versions` before applying changes (skips if version record already exists, e.g. v1 from creation)
- **Migrations** (`db-migrations.ts`, table `schema_migrations`): all pending ones run in one `IMMEDIATE` transaction that reads the list again inside it, so the web and the stdio process may start on an old database at the same time. A migration only creates and copies; what takes long is left to the knowledge builder
- `stash_versions.started_at` is when a version began, `created_at` when it was replaced; the former answers "which version was live on that day" (`versionStartSql`)
- `getStashVersions(id, { limit?, offset? })` returns version list (descending) with file counts and sizes, includes current live version at top when newer than latest stored. Optional `limit`/`offset` paginate large histories (LIMIT/OFFSET pushed into SQL); the synthetic current-\* row occupies one slot on the first page only. No options = full list (backward compatible). REST: `?limit=&offset=` on `GET /api/stashes/:id/versions`.
- `getStashVersion(id, version)` returns full version snapshot with file content; falls back to current live stash data if version matches current version
- `restoreStashVersion(id, version)` restores an old version as a new update (creates new version)

## Knowledge Index (src/server/knowledge/)

Why it exists and why without a language model: `docs/adr/0003-knowledge-index-and-map.md`.

- **One door:** `db.knowledge` (class `Knowledge`, `index.ts`). Routes, MCP tools and `db.ts` call it, not the stores behind it. `rules/` holds the pure rules (names, tables, first sentence, versions, places on the map), without a database and tested alone. What counts as Markdown and what a line of it is stands in `rules/markdown.ts` alone, also for the search and `read_stash_file`: a heading that a hit names must be found as a `section`.
- **Kept data and derived data are apart.** Migration 15 `knowledge_kept`: `stash_links`, `map_places` and `stash_versions.started_at` cannot be computed again and are in the ZIP export (it also adds `access_log.client`; the log is not exported). Migration 17 `state_and_file_removal` adds `state_written` to `stashes` and `stash_versions`, and `stashes.files_removed_at`, which `changed_at` needs (`changed-at.ts`); all are exported. Migration 16 `knowledge_index`: `stash_index`, `stash_terms`, `stash_ties`, `stash_facts`, `stash_fact_keys` can be emptied at any time and are built again. Never put something a user or agent entered into the second group.
- **Who writes when:** `db.ts` calls `knowledge.wrote(id)` after the commit of every write that made a version, and of a delete; it renews index, table rows and ties of that one stash. It never throws: a failure is logged, and the row stays behind its stash version until the builder finds it. State and links alone do not reach it. After an import `reset()` empties the index.
- **Builder** (`builder.ts`, started by `src/instrumentation.ts` and `src/server/mcp.ts`): one stash per slice, each slice a transaction of its own, then a rest as long as the slice took, because the process also answers requests. Order: missing or outdated index rows, then ties, once a day all ties again, then the map. A slice may run twice without harm, so the web and the stdio process share the work without a lock; when the other one is writing it tries again shortly after. Background work, the map included, writes only through `writeNow()` / `writeInTurn()` (`slices.ts`), which never wait for the lock. Tests build in one go with `runBuilderToEnd(db)`.
- **`RULES` in `rules/caps.ts`** is the version of the rules. Raise it whenever a change makes the index or the ties of an unchanged text come out differently; otherwise old rows stay. `CAPS` beside it bounds how much of a text is read.
- **Reading never writes.** SQLite works synchronously in the one process, and the other process may hold the write lock, so a `GET` that builds what is missing would stop every other request. While too much is missing, `overview()` answers `ready: false`, and so does `context()`, also while only the ties of that stash are missing (`readiness.ts`, which remembers that the store is ready instead of going through all stashes at each call). Everything else answers from what is there.
- **Kept in memory, one change at a time:** the names of all stashes, for short names and mentions (`name-watch.ts`). A write of this process goes in through `note()`; one of the other process shows in `PRAGMA data_version`, and then the names are compared again. Computing them anew at each write held up a store of 5,000.
- **Join the search index through `FTS_MATCHES`** (`fts.ts`): FTS5 loads the text of every file for any column asked of `stashes_fts`, the ID included.
- **On request, not stored:** what changed (`change-store.ts` compares the files with the version live at the date and keeps the results in memory), which ties are shown (`TieStore.shownFor`: among the five strongest of either end, with the links of agents on top), reads by agents (from `access_log`, `isAgentReadSql`; the web GUI also reads what it only previews), rows that answer a search (`answer`), `check` after a write (`fact-check.ts`).
- **State:** `metadata.state` when an agent wrote it, so it is versioned and backed up, else the first sentence of the page (`stash_index.sentence`). `state_by` says which; only `state.ts` reads or writes the key. New `metadata` without a `state` key keeps a state that a `state` write stored (`carryState`); a restore is exact and does not.
- **Links** (`link-store.ts`): up to 20 per stash, one per target, a write replaces the whole set. They belong to the stash, not to a version. An invalid one, or a `replaces` that would close a circle, is a `LinkError` (an import skips and counts it); `writeWithLinks()` turns it into a `400`, `register()` into a tool error.
- **Ended** means archived, target of a `replaces` link, or named so (`[archived]`, `[deprecated]`, …). Only `ended.ts` decides it, in SQL (`endedSql`) and in JS (`hasEndedName`); lists, ties, map and overview use it.
- **Map** (`map-store.ts`, `map-rank.ts`): 20 cells. The main stashes are picked one after another, each the one that adds most by its reads and ties; a tie counts only as far as it is stronger than the one the other stash already hangs on, so a hub comes before its parts and they hang on it. A stash on the map never changes its cell. It leaves when it is deleted or ended, or in the daily pass when another one adds clearly more, at most two a day and none in the 14 days after an import. People find a stash by its place, so a change to the ranking must not move the others.
- **Map of a time window** (`map-window.ts`, `overview(since, time)`): the rule of the map among the stashes whose `changed_at` lies inside, worked out at each request; it writes nothing. A window is read as a step on the way from the whole map through all wider times of `MAP_TIMES` (`src/map-days.ts`, the one list for server and GUI): a main stash that is shown stays, in its cell, until it falls out of the time, and only free places are filled: a stash with a place on the map comes back to that if it is free, any other takes first one that no stash owns there. So between two neighbouring steps nothing moves and few signs change; tests check it over grown stores.
- **`auto`** (`map-times.ts`, pure: which stashes a time holds) stands in that row where 365 days would: the 8 that changed last and up to 6 tied to them are main stashes whatever their rank, and the weakest others give way. It fills up with older ones, so what it holds is a set and not a date: filter by membership, never by `window.from`. `window.older` is there for `auto` alone and tells it from `days=365`, which is a step from 730 and does not pass through `auto`; shorter times do.
- **All times in one answer** (`levels()`, `/api/overview/levels`): every stash is named once, a level holds IDs only. The slow part runs in slices with `setImmediate` between them (`prepareLevels`). The answer is kept until any write but a row of the access log, and for a minute at most. Which ties are shown is slow to ask for thousands of stashes, so only the `MAX_RANKED` (100) with the highest sum of reads and tie weights, those on the map and the recent ones of `auto` are ranked. With 5,000 stashes and 92,000 rows of ties: 100 to 115 ms after a write, no block over 40 ms (once after the start of the process about 175 and 85 ms), 0 ms when kept; a single window about 70 ms after a write, the whole map 37 ms.
- **The hits of a search on the map** (`levelsOf(query, tag)`, `?search=` of the same endpoint): `SearchStore.searchHits` gives every hit of `searchStashes`, best first, with its quality from 0 to 1; both share one ranking, so list and map cannot differ. The first step is then a map of all time of its own, chosen among the hits alone, and the best hit counts as much as five full ties (`MATCH_SHARE`, by the third power of the quality: a word in passing has about half the rank of one in the name). A hit keeps the cell it has on the map of the store if that is free. Nothing of it is kept or stored; it waits for its turn in `db.searches`, and the same one asked for twice at a time is worked out only once. With 5,000 stashes and a word in nearly all of them 110 to 175 ms each, no block over 61 ms. What a stash on it is tied to (`/related`) knows nothing of the search and may name others, on purpose.
- `stash_relations` is not part of this: it holds shared tags for the graph endpoints, is written inside `createStash` / `updateStash`, and stays as it is.

## DB Singleton (src/server/singleton.ts)

- Uses `globalThis` to persist DB instance across Next.js HMR reloads in development
- Single `getDb()` function returns the shared `ClawStashDB` instance
- Prevents multiple DB connections during hot module replacement
- Periodic session cleanup via `setInterval` (every 1 hour), interval reference stored on `globalThis` to prevent duplicates during HMR

## Middleware (src/middleware.ts) + Rate Limiter (src/server/auth-rate-limit.ts)

- **Requests with a body to `/api/` and `/mcp` do not go through it** (matcher): Next.js would read the body into memory before the token is checked and cut it at 10 MB without an error. Their headers come from `headers()` in `next.config.ts`, all but HSTS; both use `src/server/response-headers.ts`, so a header is added there. The body is read by `readBody()` (below). Of a body that does go through it Next.js keeps 1 KB (`experimental.proxyClientMaxBodySize`), so a route outside `/api/` and `/mcp` cannot take a body
- **CORS**: Permissive `Access-Control-Allow-Origin: *` on all `/api/*` and `/mcp` routes -- required for AI agent access from any origin (localhost, LAN, remote)
- **Preflight**: OPTIONS requests return 204 with CORS headers
- **Security headers** on all routes: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-DNS-Prefetch-Control: off`, `X-Frame-Options: DENY`, `Permissions-Policy` (camera/mic/geo/payment off), and a minimal **additive CSP** (`base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'`) that deliberately omits `script-src`/`style-src`/`default-src` (a full nonce-based CSP is tracked in issue #349). But for the requests above, the matcher covers **every** path, `_next/static` and `favicon.ico` included: the catch-all page renders the app under any path that is not a real asset, so an excluded prefix is a prefix without clickjacking protection (`middleware-matcher.test.ts`)
- **HSTS is conditional**: `Strict-Transport-Security: max-age=31536000` is emitted only for a request that came over HTTPS (`isHttpsRequest`, `src/server/trusted-proxy.ts`): with `TRUST_PROXY` by the `X-Forwarded-Proto` entry of the outermost declared proxy, else by `nextUrl.protocol`, which Next.js derives from the same header without asking who wrote it. Plain-HTTP/LAN deployments (the documented default) never receive it, so browsers are not pinned away from `http://host:3000`
- **Rate limiting** lives in `src/server/auth-rate-limit.ts` (NOT in middleware) so the success path can clear the per-IP counter. Invoked from:
  - `/api/admin/auth` (POST): 10 attempts / 15 min per IP, recorded only on real attempts; cleared on successful login. On top of that a **login ceiling** of 50 attempts / 15 min across all clients (`DEFAULT_LOGIN_GLOBAL_MAX`; env `LOGIN_GLOBAL_MAX`, `0` = off, read per attempt via `resolveLoginGlobalMax`), reset by a successful login as well -- the only bound no client address can get around, at the price that no new browser can log in once it is reached until the window ends (sessions and API tokens keep working)
    - A browser that has logged in before is counted under `login-device` instead: an own bucket of 10, past the ceiling, which such a login must never reset. `LoginDeviceStore` signs the cookie `clawstash_login_device` (HttpOnly, SameSite=Strict, path `/api/admin/auth`, 90 days, ID kept on renewal) with a per-install secret in `app_settings` and the current password, so a rotation voids it. It is no session
  - `/api/tokens/validate` (POST): 10 attempts / 15 min per IP (separate scope), neutralizes the brute-force oracle
  - `/api/admin/session` (GET): same `token-validate` scope when a token is supplied
- **Client-IP detection**: `extractClientIp()` (rate-limit key and access-log IP) reads `X-Forwarded-For` (the entry `TRUST_PROXY` hops from the right, `forwardedValue`) / `X-Real-IP` only with `TRUST_PROXY` -- both are plain client headers otherwise. Without it `getClientIp(req, scope)` keys the `login` bucket by a best-effort peer address: the last `X-Forwarded-For` entry, which Next.js fills from the socket when the client sends none and which a client that does send one controls. That keeps honest clients apart and is never the only limit on `login` (ceiling above). `token-validate` / `logout` have no client (`undefined`) without `TRUST_PROXY`, i.e. no limit and nothing stored, and so has any request without a usable address -- never a shared bucket, which on `/api/admin/session` would lock every user's UI
- **Limiter memory** is bounded: at most `MAX_BUCKETS_PER_SCOPE` (10,000) buckets per scope, the oldest goes first. The ceiling is kept outside the buckets, so no number of clients pushes it out

## Input Validation (src/server/validation.ts)

- Zod schemas for all POST/PATCH API routes: `CreateStashSchema`, `UpdateStashSchema`, `CreateTokenSchema`
- Size limits per field: name (500), description (50K), tags (50 x 100 chars), metadata (50 keys), files (100 x 255 char filenames, 10MB content each), language (50 chars)
- Filename validation rejects path traversal characters (`/`, `\`, `..`, null bytes)
- Token scopes auto-deduplicated via `.transform()`
- `MAX_IMPORT_SIZE` (100MB) exported for the import route; `MAX_REQUEST_SIZE` (50MB) is one request over REST or MCP, all files of a stash together
- `readBody()` (`src/server/request-body.ts`) reads every body but the ZIP: `413` above the limit, `503` when what has arrived of bodies above 10 MB would take more than 100 MB together (`withBody()`, which the import uses as well), `413` when more than 10 MB of a body are JSON outside of strings. Call it after the token is checked; a route anyone may call passes a `limit` below `MAX_REQUEST_SIZE`, and then the body also has to arrive within 5 seconds (`408`). Never `req.json()` or `req.text()`, which have no limit
- `formatZodError()` helper converts Zod issues to a single human-readable error string
- Zod validates and strips unknown fields, preventing arbitrary data injection

## Authentication (src/server/auth.ts)

- Shared auth utility used by all protected API route handlers
- Two token types: Admin sessions (`csa_` prefix) and API tokens (`cs_` prefix)
- Admin login via `ADMIN_PASSWORD` env variable (password-based, not static token)
- Session duration configurable via `ADMIN_SESSION_HOURS` (default: 24, 0 = unlimited)
- Admin sessions stored as SHA-256 hashes in `admin_sessions` table with expiry
- A session is bound to the admin password it was issued under: `password_binding` = HMAC-SHA256 over the raw session token, keyed by an scrypt derivation of the password (fixed salt `clawstash:session-binding:v1`, memoised per process and password -- `sessionPasswordBinding`, `stores/session-store.ts`, migration 13). Changing salt or scrypt parameters signs every admin out. `validateAuth` passes the current `ADMIN_PASSWORD`; a mismatch -- a rotated password, or an unbound row from before the migration -- deletes the row and fails. Computed over the raw token on purpose: the DB holds only the token hash, so no crackable verifier of the admin password is stored. Consequence: a binding cannot be recomputed or bulk-checked without the raw token. Processes that share one database but run with different `ADMIN_PASSWORD` values delete each other's sessions as they are presented -- during a rolling deploy that changes the password, a session issued by a new instance dies on the first request an old instance serves, and vice versa, until all instances carry the same password
- Scope hierarchy: admin implies all, write implies read
- Auth functions work with `NextRequest` objects (adapted from Express middleware)
- When `ADMIN_PASSWORD` is not set, all features are open (dev mode)

## API Route Handlers (src/app/api/)

- Next.js Route Handlers replace Express routes
- Shared helpers in `src/app/api/_helpers.ts`: `checkScope()`, `checkAdmin()`, `getBaseUrl()`, `parsePositiveInt()`, `parseJsonBody()`, `getRequestInfo()`, `requireStashId()` / `resolveStashIds()` (short IDs), `parseSince()`, `writeWithLinks()`
- `await checkScope(req, scope)` validates auth and returns `{ ok: true, auth, client }` or `{ ok: false, response }`. Before a 401 / 403 it reads the body away (`refuseCaller()`, at most `MAX_REQUEST_SIZE` and 5 seconds, then the answer closes the connection): a client that sends first and reads later would lose the answer. `client` is the caller's name for `logAccess`
- `checkAdmin(req)` validates admin-level auth, same shape without `auth` and `client`
- `getBaseUrl(req)` extracts base URL from request headers for OpenAPI schema
- `parseJsonBody(req, { limit?, ifEmpty? })` returns `{ data }` or `{ error: NextResponse }`: JSON through `readBody()`
- `getRequestInfo(req)` extracts IP and user agent for access logging
- All handlers use `NextRequest`/`NextResponse` from `next/server`
- Dynamic route parameters via `params` promise (Next.js 16 convention)

## API Token Management (src/app/api/tokens/)

- Token format: `cs_` prefix + 48 hex chars (24 random bytes)
- Tokens stored as SHA-256 hashes in the database
- Admin protection via shared auth (admin session or API token with admin scope)
- **Optional expiry (#819, migration 14):** `api_tokens.expires_at` is nullable, NULL = never expires -- the state of every token from before the migration and the default of a create without a lifetime, on purpose (no existing client is cut off; a default lifetime would be a behaviour change that needs the owner). `POST /api/tokens` takes `expiresInDays` (integer, 1 to `MAX_TOKEN_EXPIRY_DAYS` = 3650, `validation.ts`), a relative value so the expiry comes from the server clock alone; `TokenStore.createApiToken` turns it into the ISO timestamp and refuses a non-positive / non-finite value itself rather than issuing a never-expiring token. The single check is `TokenStore.validateApiToken` (`isExpired`): every auth path -- `checkScope` / `checkAdmin`, `/mcp`, `/api/tokens/validate`, `/api/admin/session` -- reads its result, and an expired token returns exactly what an unknown one does (`{ valid: false, scopes: [] }`), so no route can tell the two apart. An unparsable `expires_at` counts as expired (fail closed, like a corrupt `scopes` row). Validation stays a pure read: an expired row is **not** deleted (unlike an expired admin session) -- it stays in `GET /api/tokens` with its `expiresAt`, the GUI marks it "Expired", an admin deletes it. The expiry is fixed at creation; there is no update route. The GUI offers 7, 30, 90 days, 1 year and no end (`TERMS`, `ui/settings/TokenForm.tsx`; 90 days preselected), so the default of the GUI differs from that of the API on purpose
- Scopes: read, write, admin, mcp. `read < write < admin` is a ladder (`hasScope()` in `auth.ts`); `mcp` sits outside it as a **transport gate** for `/mcp` -- it grants no data access, and every MCP tool is authorized by `read`/`write` exactly like the REST routes

## Spec Architecture (Single Source of Truth)

- **`src/server/shared-text.ts`**: Shared text constants (`CLAWSTASH_PURPOSE`, `CLAWSTASH_PURPOSE_PLAIN`) used by OpenAPI and MCP spec
- **`src/server/tool-defs.ts`**: Single source of truth for all MCP tool definitions (name, description, Zod schema, return type). Consumed by mcp-server.ts, mcp-tools.ts, mcp-spec.ts, and `/api/mcp-tools`
- **`src/server/agent-guide.ts`**: Single source of truth for the operational agent guidance -- limits (imported from validation.ts / the stores, never retyped), the endpoint map, the shared prose blocks (when to store, workflow, conventions, errors, maintenance), the compact MCP `instructions`, the SKILL.md (`GET /api/agent-skill`, MCP resource `clawstash://guide/skill`) and `/llms.txt`. mcp-spec.ts builds the onboarding guide from the same blocks; `get_server_info` returns the same limits + endpoints as JSON. Also home of `memoizeByBaseUrl`. Rule: new agent-facing prose goes here once, the surfaces only frame it -- and every number in it is an import
- **`src/server/mcp-spec.ts`**: Uses Zod's own `z.toJSONSchema()` (target `openapi-3.0`) to auto-convert Zod schemas from tool-defs.ts to JSON Schema for the spec output. Pulls data types from OpenAPI. No hand-written JSON Schema.
- **`src/server/openapi.ts`**: Uses `CLAWSTASH_PURPOSE_PLAIN` from shared-text.ts for `info.description`
- **`src/components/api/api-data.ts`**: what the GUI builds itself: the MCP configs, the onboarding prompt and `getRestConfigText()`, which derives the endpoints from the OpenAPI JSON. No list of tools or endpoints -- those come from the server.
- **Data flow**: tool-defs.ts -> mcp-server.ts (registration) + mcp-spec.ts (JSON Schema) + /api/mcp-tools (summaries) -> frontend

## OpenAPI Schema (src/server/openapi*.ts)

- Dynamic base URL from request headers
- `openapi.ts` puts it together; `openapi-knowledge.ts` holds lists, state, links, overview, activity and versions, `openapi-admin.ts` the admin routes, `openapi-parts.ts` what they are built from
- Every operation goes through `needs(scope, …)`, `open(…)` or `tokenOptional(…)`: they add `security`, the scope in the description, 401 and 403. `openapi.test.ts` reads every `route.ts` and fails when a method, its scope or its `security` differs from the document
- Uses shared purpose text from `shared-text.ts`
- Served at `/api/openapi`

## API Client (src/api.ts)

- Centralized fetch wrapper with error handling
- Module-level auth token (`setAuthToken()`) included in all requests automatically
- All methods return typed promises
- Query parameters built with URLSearchParams
- Sends `X-Access-Source: ui` header for UI access tracking

## Web GUI -- where it starts (src/app/Gui.tsx, src/ui/app/entry.ts)

- `src/app/page.tsx` and `src/app/[...slug]/page.tsx` both render `Gui.tsx`. The server draws nothing: the GUI is one client-only chunk (`src/ui/app/entry.ts`), so nothing in `src/ui/` needs a guard for a missing `window`.
- Before React draws, `entry.ts` calls `ahead()`: it checks the session and asks for the chunk and the data the address already names, side by side. Without it they would wait for one another.
- **Chunks** (`ui/shared/part.ts`, `ui/app/parts.ts`): `part(load)` gives `.soon()` (ask early), `.use(wanted)` and `.useLoaded(wanted)`, whose `again` is there when the code did not come; `lazily(load)` is the same as a component and shows `<NoPart>` then (a line with "Try again", or "Reload" after an update). A second after the first screen `loadParts()` loads all of them while the browser is idle, so an open tab outlives an update of the server. Not `next/dynamic`: React holds back the content behind a fallback by up to 300 ms, once more per nesting. The style sheet of a screen comes with its chunk.
- **What the first screen does not need waits** for `useShown()` / `isShown()` (`ui/app/shown.ts`), which turn true shortly after the first `Screen` has shown its content.
- `src/app/layout.tsx` has the fonts (`src/fonts/`, served by the app) and `bootScript` (`ui/app/boot.ts`) in `<head>`. The script sets the theme before the first paint and takes `popstate` before Next's router does.
- **Crash guard:** `components/ErrorBoundary.tsx` stands around the whole GUI and again around each screen (`App.tsx`), so a screen that throws leaves the top bar usable. It offers try again, reload and the start page, and logs to the browser console only.
- The GUI itself asks no other host. The build and the update hint come from `/api/version`.

## Web GUI -- addresses and history (src/ui/app/{route,nav,Screen,keepFocus})

- `route.ts` is pure: `to.*` builds a route, `format()` / `parse()` go to and from an address, `screenKey()` says what counts as the same screen. A link is `<Link to={to.stash(id)}>`, never a path written by hand. Addresses of the graph screens lead to the map or the stash.
- `nav.ts` is the history, no library: `go()` makes an entry, `replace()` does not (filter, tab, view or time of a search, a letter in the search field), `back()` leads to the screen before. Each entry keeps scroll places and focus: a box that scrolls has `data-scroll`, an element to come back to has `data-key`. `<Screen ready>` puts both back once the content is there.
- The entry lies in `history.state.cs` beside Next's own mark `__NA`; both depend on how Next's router treats foreign entries, so try back and forward after a Next upgrade. Writes are throttled: Safari allows 100 in 30 seconds.
- `keepFocus.ts`: the focus never falls to `<body>` when its element goes away. It moves to the element with the same `data-focus`, else to the nearest container, else to the heading of the screen. A component that swaps one control for another gives both the same `data-focus` instead of moving the focus itself.

## Web GUI -- state and data (src/ui/app/{store,useLoad,useSession})

- React state and small module stores, no state library. `useApp()` (`store.tsx`) has the width class (`phone` below 700 px, `narrow` below 1100, `wide`), the session and the favorites.
- `useLoad(key, fetcher)` is the only way a screen reads: it keeps the last 30 answers, shows a kept one at once and asks again when it is used or the window gets the focus. After a write call `refresh(prefix)` or `put(key, value)`, after a delete `without(prefix)`: nobody asks for what is gone. `forgetAll()` at sign-out empties it; a module with an own memory registers with `onForget()`.
- The admin session token lies in localStorage (`clawstash_admin_token`). An error of a request goes through `onLoadError`, which checks the session: gone means the login, changed scopes are taken over.
- What a browser keeps (theme, start view, time of the map, favorites, recent stashes and searches, order of the table, drafts, zoom of diagrams) is in localStorage, nothing of it on the server. The one exception is "seen" (`/api/seen`), one value for the store.
- **Unsaved text never blocks the way out:** `useUnsaved(dirty, keep)` keeps a draft and says so with **Undo**. Only closing or reloading the tab asks.

## Web GUI -- layers, keys, notices (src/ui/app/{layers,useKeys,toast}, src/ui/shared/)

- `useLayer(active, close, { modal })`: Esc closes the topmost layer only, then goes one screen back. No component listens to Esc itself. In a text field Esc closes only a modal layer.
- `useKeys()` holds the keys of a screen; they rest in fields and while a modal layer is open. A new key goes into `Help.tsx` too, the list behind `?`.
- **No confirm dialogs.** What can be undone happens at once and `say(text, { undo })` offers Undo; what cannot asks for a second click in the same place (`<Sure>`, `useSure`, `<SureItem>` in a menu). `fail(what, error)` stays until closed or until what failed works after all: `api.ts` ties each error to its request; what is no single request has a name (`fail(text, 'backup')`, `over('backup')`, which also ends `backup/<id>`).
- `Menu` / `MenuItem` for menus, `Seg` for a choice among few, `Dialog` only for the list of keys. Look into `src/ui/shared/` before building another.

## Web GUI -- styles (src/ui/app/theme.css, `src/ui/__tests__/css-rules.test.ts`)

- Colours only as tokens: `--t-*` for the shell, `--in-*` inside content. Dark is the default, `t-light` on `<html>` is light, `t-sys` follows the system. A colour written out fails the test, and `theme.test.ts` checks the contrast of both themes.
- Every style sheet has a prefix (`mp-` map, `tb-` table, `sp-` / `sd-` / `sv-` stash, `sr-` search, `ed-` editor, `se-` settings, `in-` content, `t-` shared), listed in `css-check.ts`. A new file needs a line there. Layout reacts to the width of its container, not of the window.
- **Components in `src/components/` keep their class names**, because sanitiser and tests know them. The `kept.css` of the folder that uses them (`app/`, `content/`, `edit/`) gives them the look; only that file may name a class without the prefix.

## Map (src/ui/map/)

- `layout.ts` is pure: size in, places out. **Two grids, one set of cells:** the server gives a main stash its place in five columns of four and keeps it (`knowledge/rules/placement.ts`); both must agree on that. Below 1000 px each column becomes a band of two by two signs, one band below the other, so neighbours stay neighbours; a phone held sideways, and any window from 640 px on where ten signs below each other would have room for their names only, keeps the five columns, closer together. `frameOf` is null only where neither has room, and then `List.tsx` is shown, as while the map is being built. Everything asks `Frame` (`columns`, `edge`, `isClose`), never the width.
- The plane gets what the row above it leaves: `useRoom.ts` measures that row before the first paint, because the one of a search may have two lines; `barOf` is only the guess before that.
- `model.ts` sorts the overview into signs and names, `look.ts` decides what a sign says in its room, `plan.ts` puts it together with places and lines. What pointing, arrow keys and dropping files need (`closer.ts`) loads after the first screen.
- **Zoom is time:** `span.ts` has the levels (all, then `MAP_TIMES`), those with a name for buttons, keys and menu (`NAMED`), and the choice kept in the browser (default `auto`). `useOverview.ts` asks for the one it shows first, and for all others in one answer (`LEVELS`) once the browser is idle or the hand is faster; all keys start with `OVERVIEW`, so `refresh(OVERVIEW)` renews every level. Within a time `total`, `ended` and `changed` still count the whole store: `mapData()` leaves out changes from before `window.from`, but for a stash that `auto` holds.
- **One map for two screens:** `MapBody.tsx` draws it, and what differs comes through `MapViewContext` (`view.ts`): the time it looks at, the row above it, where the numbers lead. `MapScreen.tsx` is the map of the store, `search/HitMap.tsx` the one of a search. A new part of the map asks `useMapView()`, never `spanSetting` or the route.
- The time of a search is its own: it starts with all, stands in the address (`search/address.ts`) and leaves the one of the start page alone.
- **The motion** lies in `zoom/` and in the chunk of the plane. React draws one level at rest and all things of the others hidden beside it (`cast.ts`); it renders nothing while something moves. `score.ts` is pure: the picture as a function of one number, the level, which may lie between two. `engine.ts` holds the aim of the hand and a critically damped spring (`spring.ts`) that follows it, and `movers.ts` writes `transform` and `opacity` of what differs between the two levels. No layout is read or written per frame, one `requestAnimationFrame` runs only while something moves, and every change of aim goes on from where the picture is. 130 ms after the last turn of the wheel the aim becomes a whole level, and that is the choice. Around `auto` things go and come by rule, not by date, and one that gave way may stand elsewhere at the next level (`again`). New things on the map: give them places by level in `cast.ts` and a cue in `score.ts`, never a CSS transition.
- The wheel is an own listener that is not passive (`useWheel.ts`): React's `onWheel` cannot `preventDefault()`, and Edge then lets the whole page bounce at every turn. Ctrl/Cmd, sideways turns and an open menu are left alone. After a turn the resting pointer chooses nothing until it moves (`useRest.ts`).
- **Two fingers** (`usePinch.ts`) are turns of the wheel for the engine. Between `hold()` and `letGo()` it never settles, however still the fingers are; then it goes to the nearest level. The listeners are not passive, and `touch-action` on the plane keeps the browser from enlarging the page. Once the page is enlarged both let go, else nobody could make it small again. One finger stays with the browser.

## Content (src/ui/content/)

- `<Content file mode>` draws any file: `page` finished, `source` as text with line numbers. `kind.ts` decides which view; above `PAGE_LIMIT` / `HIGHLIGHT_LIMIT` a file is shown as source or without colours. Source is drawn in pieces (`pieces.ts`).
- **A Markdown page is one string until it is on the screen.** `markdown.ts` parses and notes the lines of each block, `sanitizeHtml()` cleans, `decorate.ts` adds marks, table classes and heading buttons to the string. Nothing changes the mounted page afterwards (#286).
- Line numbers in the page are `data-line` / `data-end`. While parsing they carry a random mark (`OWN`), so that a `data-line` written in a stash is dropped and cannot move a jump.
- Places are lines: search hits, headings, changes and `?file=&line=` all lead there (`useSpots.ts` and `spots.ts` in `ui/stash/`).

## Stash page (src/ui/stash/)

- **What scrolls is one file, what turns pages is all files.** The tab Page has four views (`pageView` in `useStash.ts`, kept in the browser): `auto`, the default, `single` and `full` mount one file and scroll it (`rollOut`), `split` has all of them in at most two columns. A phone is always as with `auto`; a low window and a text that is slow to lay out (`layout.ts`) turn no pages and show one file, too; the row of the tabs says why (`lack`), and Split tries again when it is chosen anew.
- How wide the one file is says `fitOf` in `parts.ts` (`data-fit`, widths in `page.css`): `edge` up to the edges of the sheet, `whole`, `wide`, `sheet`, `text`. A view changes only the box around a report, never its `srcdoc`, which would load it anew. `--sp-room` is the height a report or a drawing fills.
- `usePages.ts` decides which file that is: the place (`place.ts`), else the address, else the first; it holds over every change of view. The contents list the headings of a file once it has been open, until then its name. The ids of headings depend on the place of the file in the stash, so look for one only inside its own `[data-file]`.
- `parts.ts`, `measure.ts`, `pack.ts`, `layout.ts`: for `split` the finished page is measured and packed into columns, and pages are turned sideways. Turning, scrolling and another view keep the place (`place.ts`), a line of a file. A report has no lines: a new size or another view that scrolls keeps the reader where they are in it, `split`, another tab or a reload leads back to its start.
- Where one file scrolls only the view does: a report or a very long file is a scrolling sheet of its own on turned pages only (`rollOf` in `spots.ts`).
- In a wide window no tab has a foot: what a tab brings along goes into the row of the tabs with `<InRow>` (`frame.tsx`, a portal into `RowSlot`), and `Maximize` is last there on every tab. Only the form of the details keeps Cancel and Save below it; `Foot.tsx` is for the phone. In the full window `.sp.big` fills the window as a whole: head and band are gone, the row stays, so the same button leads back.
- The band (what belongs together) lies over the lower end of the sheet on every tab that has it (`sp-over`, `edges.css`), so the sheet never changes its size, or `usePages` would lay the text out anew. `--sp-cover` is the space that what scrolls leaves at its end. `useAway.ts` shows the band once per stash and takes it away after `STAY_MS`, unless the mouse or the visible focus holds it; reading down or a press into the text takes it away at once, reading up brings it back as far as one scrolls. It sets `--sp-there` (0 to 1) on the band only, because on the screen every line of the text would inherit it, and `data-band` on the screen while the band takes clicks.
- The pointer over a report is told to the iframe only: `[data-scroll]:has(iframe)::after` catches it in the lowest strip while the band is away. In Split that strip is only what the columns leave free (`BELOW` in `layout.ts`): nobody can scroll their last lines up from under the band. A new box that scrolls under the band needs `--sp-cover` at its end and a place in `BOXES` (`useAway.ts`).
- Several files stand in `FileList.tsx` left of Page, Source and Changes in a wide window; else as chips or a menu in `Tabs.tsx`, on the phone always as a menu.
- Changes of a Markdown file are shown inside the finished page (`inPage.ts` with `pageMerge.ts`, `pageWords.ts`, `pageFold.ts`); other files as lines (`ui/diff/`).
- `useStash.ts` loads the stash, `useVersions.ts` its versions.

## Editor (src/ui/edit/)

- `useEditor.ts` holds the form, `form.ts` what is sent: only changed fields, checked against the limits of the server. State and links alone write no new version, and the button says so.
- **Drafts** (`draft.ts` over `utils/editor-draft.ts`): kept while typing, per stash or way into a new one, with up to five side by side. Each belongs to the editor that wrote it, which overwrites and removes only its own; another tab's draft is offered, never replaced.
- **Saved meanwhile** (`useSaving.ts`, `merge.ts`): the server takes every write, so the editor looks for a newer version before it saves and asks: **Take theirs** or **Keep mine**. The second puts both changes together by lines (three-way, `mergeText`); where both changed the same lines mine stays, and a notice names the place. Changes to notes alone are taken over without a question.
- `history.ts` is the undo of each file, because a merge or a dropped file writes into the text from outside. `TextEditor.tsx` is a `<textarea>` over the coloured text (`Paint.tsx`), no editor library.
- File import: drop files on the editor, the map or the table, or take **From files** / **From clipboard** in the `+` menu (`ui/app/begin.ts` carries them into the editor). `utils/file-import.ts` reads and refuses; every refused file is named with its reason.

## Settings (src/ui/settings/)

- Each area exports a line, a tile and a page; `SettingsScreen.tsx` shows the board or one opened area. The numbers of a tile and what is running are kept in `cell.ts`, so that a run goes on when the page closes.
- The list of REST calls is read from `/api/openapi` (`calls.ts`), the tools from `/api/mcp-tools`: no list of routes or tools in the GUI.

## Hooks (src/hooks/)

- **useClickOutside.ts**: closes a dropdown on a click outside. While enabled it consumes Esc, so that the layer below stays. Used by TagCombobox and MetadataEditor.
- **useFocusTrap.ts**: keeps Tab inside a dialog or full screen. Used by `Dialog` and MermaidDiagram.
- **useCodeBlockCopy.ts**: one delegated click handler for the copy buttons inside rendered Markdown -- returns `{ handleClick, announcement }`. `handleClick` is referentially stable (state in refs), so it can be passed into the `MarkdownBody` memo. See "Markdown Code Copy" below.
- **useQuickSearchHint.ts**: `⌘K` on Apple platforms, `Ctrl+K` elsewhere.

## Shared Utilities (src/utils/)

- `clipboard.ts`: `copyToClipboard()` with modern Clipboard API + fallback for non-HTTPS
- `file-import.ts`: reads picked / dropped files into editor rows -- `readImportedFiles()` plus the pure `sanitizeImportedFilename()` (basename only, no path separators / `..` / control characters, exactly what the server's `isValidFilename()` accepts); text vs. binary is `decodeTextBytes()` in `binary.ts` (UTF-8 / UTF-16 BOM, else valid UTF-8 without NUL, else Windows-1252 for a `TEXT_FILE_EXTENSIONS` name without NUL; anything else is stored as base64). Oversized files are rejected before the read when the byte size exceeds `3 * maxContentLength`, and exactly after decoding otherwise.
- `format.ts`: `formatBytes()`, `formatBuildVersion()` (`vYYYYMMDD-HHMM` from the build date), `formatExportTimestamp()`. Numbers in the GUI: `count()` and `some()` in `ui/shared/count.ts`; dates: `ui/shared/when.ts`
- `code-copy.ts`: Copy-button scaffold for fenced code blocks in rendered Markdown -- `wrapCodeBlockWithCopy()` (markup), `findCodeCopyTarget()` (click resolver; copies only from a renderer-shaped block -- `div.code-block > pre > code` holding only text and Prism `<span>`s with at most `class` / `title` -- and refuses anything else, because raw HTML can forge the scaffold with text that is in the DOM but not on screen), `setCodeCopyState()` (transient feedback). See "Markdown Code Copy" below.
- `markdown.ts`: `sanitizeHtml()` (DOMParser, allowlists of tags, attributes and classes, external links in a new tab), `isUnsafeUrl()`, `readHtml()`. The one sanitiser for HTML out of a stash; the parser on top is `ui/content/markdown.ts`.
- `markdown-classes.ts`: class allowlist applied by `sanitizeHtml()` -- raw HTML in Markdown keeps a `class` only if a Markdown renderer emits it, on the element and in the position the renderer uses (`code-block`, `code-copy-btn`, `code-copy-icon`, `heading-anchor`, `mermaid-placeholder`, `language-*` on `<code>`, `token` + the Prism token names `ui/content/kept.css` styles). Everything else is dropped so stash content cannot borrow app CSS (#819). A new class in renderer output, or a new `.token.<name>` rule in `ui/content/kept.css`, needs an entry there -- `markdown-classes.test.ts` pins the token list against the stylesheet.
- `mermaid.ts`: `renderMermaid(code, theme?)` -- lazy-loads the `mermaid` lib via dynamic `import()`, always with `securityLevel: 'strict'`, dark unless a `theme` is given, returns `{svg?, error?}` (no throw). Shared by `<MermaidDiagram>` (`.mmd` files) and `hydrateMermaidPlaceholders()` (inline ` ```mermaid ` blocks).

## Mermaid Rendering (src/utils/mermaid.ts, src/utils/mermaid-hydrate.ts, src/components/MermaidDiagram.tsx, src/components/MarkdownBody.tsx)

- `mermaid` npm lib is lazy-loaded via dynamic `import()` on first use -- kept out of the initial bundle (Next.js auto-code-splits dynamic imports)
- Single shared render entry point: `renderMermaid(code, theme?)` returns `{svg?, error?}`. `theme` covers look, colours and font only; `securityLevel: 'strict'` and `startOnLoad: false` are not the caller's to set, and every SVG goes through `sanitizeSvg()`
- **Renders are serialized globally** (`renderChain` promise in `mermaid.ts`): Mermaid keeps mutable global state for the duration of a `render()`, so overlapping calls corrupt each other into blank/broken SVGs. At most one render runs at a time, app-wide.
- **Two render paths sharing the util:**
  - Standalone `.mmd` / `.mermaid` files -> React component `<MermaidDiagram>` through `ui/content/MermaidView.tsx` (SVG held in component state)
  - Inline ` ```mermaid ` blocks in Markdown -> marked custom `code` renderer emits `<div class="mermaid-placeholder" data-mermaid-source="BASE64">`. The rendered blob is wrapped in `<MarkdownBody html={…}>` (a `React.memo`) and `hydrateMermaidPlaceholders(root, themeOf)` (`mermaid-hydrate.ts`) is called from an effect in `ui/content/MarkdownView.tsx` after every render to fill each placeholder; what is drawn is skipped. The surrounding HTML stays a single `dangerouslySetInnerHTML` blob so nested `<table>` side-by-side layouts survive.
- **The `MarkdownBody` memo is load-bearing for F5 (#286).** The view around it re-renders many times during a full page load; React re-applies the blob's `dangerouslySetInnerHTML` on each re-render, tearing down + recreating the `.mermaid-placeholder` nodes (and any hydrated SVG), so diagrams stay blank on F5 / direct URL. Memoising the blob on its (stable) HTML string applies it once so the placeholders survive. **Do not remove the memo.** Verified with a real headless-browser repro and guarded by `MarkdownBody.test.tsx`.
- **Inline hydration is also orphan-proof (defence in depth).** `hydrateMermaidPlaceholders` claims each placeholder **synchronously** (`data-mermaid-rendered`, so re-entrant calls skip in-flight nodes) and writes the SVG when the lazy render resolves, guarded **only by `document.contains(el)`** — never by a React-effect `cancelled` flag. **Do not** render inline blocks via React components portaled into the placeholder nodes — React re-creates a `dangerouslySetInnerHTML` subtree on every parent re-render, which detaches the portal (verified; tried and reverted).
- File extensions `.mmd` / `.mermaid` registered in `src/server/detect-language.ts` (server-side persistence) and `src/languages.ts` (frontend display); `ui/content/kind.ts` decides that they are drawn
- Errors render inline as `.mermaid-error` blocks (red border, message + source echoed) -- no app crash
- Theme: `useDiagramTheme()` (`ui/content/ink.ts`) reads the colours from the tokens of the current theme; without one it is `theme: 'dark'`. Mermaid takes its theme from `initialize()` for every render after it, so `applyTheme()` runs inside the render chain and initializes again only when a diagram asks for other colours than the one before. A diagram already drawn keeps its colours: the caller renders it again. Inline blocks do that by themselves -- `hydrateMermaidPlaceholders(root, themeOf?)` stores the theme in the claim attribute and draws again in place when it differs.
- **Zoom/pan toolbar** for the standalone `.mmd` viewer (`MermaidDiagram` component): + / - / Fit / 1:1 / Reset / Fullscreen buttons, current zoom % display, mouse-wheel zoom with Ctrl/Cmd modifier, pinch zoom on touch, drag to pan. Keyboard shortcuts (`+` / `-` / `0` / `f` / `Esc`) when the viewer has focus or is fullscreen. Initial render auto-fits to width; persistent zoom per stash file via `localStorage["clawstash_mermaid_zoom_${stash.id}:${filename}"]`. Powered by `react-zoom-pan-pinch`. Inline ` ```mermaid ` blocks in Markdown intentionally stay as static SVGs (separate DOM hydration path; small diagrams in practice).

## Markdown Code Copy (src/utils/code-copy.ts, src/hooks/useCodeBlockCopy.ts)

- Every fenced code block in rendered Markdown carries a hover/focus copy button. It works wherever the page goes through `MarkdownBody`, which has the handler.
- **The button markup is part of the HTML blob, not hydrated afterwards.** The `code` renderer wraps its `<pre>` via `wrapCodeBlockWithCopy()`. Nodes _added_ to a `dangerouslySetInnerHTML` subtree by an effect are torn down whenever React re-applies the blob (#286) -- emitting the button with the block makes them inseparable. (Mermaid must hydrate because an SVG cannot be produced synchronously at render time; a static button can.)
- **Clicks run through ONE delegated React handler** per container (`useCodeBlockCopy`), resolved by `findCodeCopyTarget()`: the buttons carry no `on*` handler (the sanitiser strips those anyway) and there is no React element per button to attach to. Copy text comes from the block's `pre code` `textContent` (trailing newline stripped), so highlighting markup never affects fidelity.
- **The icon is a CSS mask** (`.code-copy-icon` in `ui/content/kept.css`), not an inline `<svg>`: `sanitizeHtml` strips SVG/foreign content from Markdown output.
- Feedback (`data-copy-state="copied|failed"` + title swap) is written straight to the DOM -- the button is not React-owned and the state is transient (`COPY_TOAST_DURATION_MS`). Status is announced through an `aria-live` region that lives OUTSIDE the memoised blob, so status updates cannot re-apply it.
- UX contract: hidden at rest, revealed on block hover / `:focus-visible` / while showing feedback; permanently visible under `@media (hover: none)`; `.code-block > pre` reserves `padding-right` so the button never covers code, including at max horizontal scroll. Empty fences get no button.

## File Attachments & Encoding (#802, src/server/file-encoding.ts, src/utils/binary.ts)

- Per stash file: `attachment` (UI shows a file card, never renders), `encoding` (`utf8` | `base64`; base64 forces `attachment`), server-managed `updated_at` (kept when filename, content, language, attachment and encoding are unchanged on update). Version files carry `attachment` + `encoding`. Columns come from migration 12, not `INITIAL_SCHEMA_SQL`.
- Server rules live in `file-encoding.ts` only: base64 check + canonical form (whitespace stripped, padded), decoded size (JS + SQL), input normalisation, what FTS may index (never base64 content), raw-route content types (SVG/unknown → `application/octet-stream`, always `Content-Disposition: attachment` for base64). `size` / `total_size` = decoded bytes for base64. The index `idx_stash_files_info` (migration 18) holds the very expression of `fileSizeSql()`, so that lists need not read the files: changing the expression needs a new index.
- Backup hash includes `attachment` / `encoding` only when they differ from the defaults, so pre-#802 stashes hash unchanged and do not re-sync.
- Client: `src/utils/binary.ts` (decode, size, `decodeTextBytes`, `readFileForStash`, `toTextFile` / `toBinaryFile` behind the editor's per-file Binary toggle, `downloadStashFile`) is shared by the stash page, editor and version views — every file download goes through `downloadStashFile`.
- HTML preview (`src/components/viewer/HtmlPreview.tsx`): `sandbox="allow-same-origin"` **without** `allow-scripts` so the parent can measure the framed page's height; never add `allow-scripts` next to it. The height is worked out from the floor up for every new width (`fit`), because a page with `100vh` in it would count the old height of the frame. What still sticks out then is an empty margin, which is hidden, or text (`readsBelow`): such a page has no height of its own, gets the one of the window (`--in-room`) and scrolls in itself; a grow guard keeps the last height after repeated growth, until the width changes. The frame inherits the `color-scheme` of the app, which its document sees as `prefers-color-scheme` (#864). `src/ui/content/HtmlView.tsx` leaves a document with a style of its own alone and lays the rest on paper that follows the theme; an SVG, and content with colours but no dark look, keep light paper in a light frame (`in-page-light`).

## Language Utility (src/languages.ts)

- Maps file extensions to PrismJS grammar keys (65+ extensions, 30+ languages)
- `highlightCode(code, language)`: PrismJS highlighting with safe HTML-escape fallback
- `detectLanguageFromContent(content)`: Heuristic content-based language detection (HTML, XML, JSON, Markdown)
- `getLanguageDisplayName(lang)`: Human-readable label for PrismJS language keys

## MCP Server (src/server/mcp-server.ts, src/server/mcp-tools.ts, src/server/mcp.ts)

- Factory function `createMcpServer(db, baseUrl, auth)` in `mcp-server.ts` registers all tools. `auth` (`McpAuthContext`) is REQUIRED and carries the caller's scopes and name (`client`, for the access log) -- the route passes what it resolved
- **The stdio entrypoint has its own door:** `createLocalStdioMcpServer(db)` (no `auth`, no `baseUrl`) is the only way to a full-trust server. `LOCAL_STDIO_AUTH` (full local trust, no token to check) is module-private behind it, so a request-served module cannot import full trust and pass it to `createMcpServer` -- it can only pass the scopes its own caller holds
- Tool definitions (name, scope, description, Zod schema) imported from `tool-defs.ts`. Handlers of the stash tools stand in `mcp-tools.ts` (`registerStashTools`), those for guides, specs and version in `mcp-server.ts`; what a tool answers is formatted in `mcp-format*.ts`
- **Scope gating lives in the local `register()` helper**, the only path to `server.registerTool` -- a new tool cannot bypass it. Required scope comes from `def.scope` in tool-defs.ts, checked with `hasScope()` from `auth.ts` (same ladder as REST: `admin` implies all, `write` implies `read`). `mcp` is a transport gate, never a capability; a denied call returns a normal tool error (`isError: true`), never an exception. "Only path" is enforced, not just asserted: `mcp-server-scopes.test.ts` fails if `.registerTool(` appears more than once in the file, if `LOCAL_STDIO_AUTH` is exported again, or if any module under `src/app/**` mentions it
- Passes `def.schema.shape` as `inputSchema` to `server.registerTool()` (MCP SDK expects raw Zod shape, not ZodObject)
- Streamable HTTP transport at `/mcp` endpoint (Next.js route handler in `src/app/mcp/route.ts`)
- Stdio transport via `npm run mcp` for local CLI integration (`src/server/mcp.ts`)
- Token-efficient design: answers have IDs of 8 characters, no empty fields and no field that only repeats another; `read_stash` returns metadata + file sizes by default (no content)
- `read_stash_file` for selective single-file content access, also one section or a range of lines (`mcp-file-part.ts`)
- `create_stash`/`update_stash` return confirmation summaries, not echoed content

## MCP Spec Generator (src/server/mcp-spec.ts)

- Generates comprehensive MCP specification as markdown text
- Tool input schemas auto-derived from Zod schemas in `tool-defs.ts` via `z.toJSONSchema()` (no hand-written JSON Schema)
- Pulls data type schemas from OpenAPI spec (`getOpenApiSpec()`) for shared data model definitions
- Served at `/api/mcp-spec` as `text/plain`
- `getMcpOnboardingText(baseUrl)` wraps the MCP spec with self-onboarding instructions (quick start, recommended workflow)
- Onboarding served at `/api/mcp-onboarding` as `text/plain` (no auth required) for initial AI self-onboarding via REST
- `getMcpRefreshText(baseUrl)` wraps the MCP spec with update-focused framing for connected AI agents
- MCP `refresh_tools` tool returns the refresh text for a connected AI whose call failed on an unknown tool or argument, or whose instance was just upgraded -- not a routine call, the response is the whole spec

## GitHub Backup (src/server/backup/, src/server/stores/backup-store.ts)

- Mirrors stashes into a GitHub repo via the **Git Data API** (blobs → trees → commits → single ref update per run) over global `fetch` — no git binary, no SDK dependency. Refs #108, ADR-0002.
- **Module layout:** `github-client.ts` (device flow + REST + Git Data), `backup-service.ts` (sync engine: hash diff, commit planning, LWW retry on 422), `backup-commits.ts` (the chain of commits, and what happens when GitHub refuses one), `backup-scheduler.ts` (globalThis-singleton: interval timer, 10 s mutation debounce, serialized run queue), `backup-crypto.ts` (AES-256-GCM token at rest + `redactSecrets`), `device-sessions.ts` (in-memory pending logins, device code stays server-side).
- **Persistence:** migration v10 adds `app_settings` (generic KV — settings JSON, encrypted token, connection, health), `backup_state` (per-stash hash/state/commit, intentionally NO FK so deletions survive until mirrored), `backup_log` (capped at 500 rows), and `stashes.backup_enabled`.
- **Mutation events:** `ClawStashDB.setMutationListener()` fires after successful create/update/delete/archive/import transactions (covers REST + MCP HTTP + import; stdio MCP is a separate process and is caught up by hash diffing on the next scheduled run). Listener errors are swallowed. A delete names the stashes whose links went with it (`unlinked`), as their `stash.json` changes too; only an import makes the run read the whole store.
- **One stash cannot stop the run:** a `400`, `409`, `413` or `422` for its tree, blob or commit is an error of that stash, provided the same commit without it works (`writeCommits`); any other failure ends the run at once. A run that left out a stash has the status `error` and counts in `consecutiveFailures`, with `synced`, `removed` and `commitSha` of what was written. A run after a change takes the stashes with an `error` along, and no run resets `consecutiveFailures` while one is left. `INDEX.md` goes into the last commit that is taken.
- **Idempotence:** `computeStashContentHash()` excludes version/timestamps; a run with no changes makes zero GitHub calls and logs `skipped`.
- **Boot:** `src/instrumentation.ts` (`register()`, nodejs runtime only) starts the scheduler so scheduled syncs run without any incoming request (and the knowledge builder).
- **Repo layout:** `<prefix>/<stash-id>/stash.json` (envelope) + `<prefix>/<stash-id>/files/<filename>` (raw) + `<prefix>/INDEX.md` (regenerated in the final commit of a run).
- **Routes:** `src/app/api/backup/*` — settings/token/device (admin), sync (write), status/log (read). Shared response builder in `src/app/api/backup/_helpers.ts`. The token never appears in any response; stored errors are redacted at write time.
- **UI:** `src/ui/settings/Backup*.tsx` (connection, form, runs, stashes) and `src/ui/stash/BackupItems.tsx` (menu of a stash; empty when nothing is set up).

<!-- Generated by claude-code-optimizer v1.56.0 -->
