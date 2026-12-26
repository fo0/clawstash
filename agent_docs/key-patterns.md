# Key Patterns -- clawstash

Detailed pattern descriptions for clawstash internals. CLAUDE.md points here; the index below names the four an agent would otherwise rebuild.

## Index -- the four an agent would otherwise rebuild

Moved from `CLAUDE.md -> Key Patterns` (context budget, v1.56.0).

- **Database Layer** -- SQLite + WAL, FTS5 search, version history, access log; delegates to `src/server/stores/`. `src/server/db.ts`
- **Knowledge Index** -- what belongs together, what changed, what stands on the map: computed from the texts in the background, read through `db.knowledge` only. `src/server/knowledge/`
- **Spec Architecture (SoT)** -- `tool-defs.ts` + `shared-text.ts` + `agent-guide.ts` feed OpenAPI, MCP spec and the API tabs; every number in them is an import. `src/server/`
- **Error handling** -- try/catch in async route handlers, error state in components, validation through `formatZodError()`.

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

- **One door:** `db.knowledge` (class `Knowledge`, `index.ts`). Routes, MCP tools and `db.ts` call it, not the stores behind it. `rules/` holds the pure rules (names, tables, first sentence, versions, places on the map), without a database and tested alone.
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
- **HSTS is conditional**: `Strict-Transport-Security: max-age=31536000` is emitted only when the request is genuinely HTTPS -- direct TLS or `TRUST_PROXY=1` + `x-forwarded-proto: https`. Plain-HTTP/LAN deployments (the documented default) never receive it, so browsers are not pinned away from `http://host:3000`
- **Rate limiting** lives in `src/server/auth-rate-limit.ts` (NOT in middleware) so the success path can clear the per-IP counter. Invoked from:
  - `/api/admin/auth` (POST): 10 attempts / 15 min per IP, recorded only on real attempts; cleared on successful login. On top of that a **login ceiling** of 50 attempts / 15 min across all clients (`DEFAULT_LOGIN_GLOBAL_MAX`; env `LOGIN_GLOBAL_MAX`, `0` = off, read per attempt via `resolveLoginGlobalMax`), reset by a successful login as well -- the only bound a client cannot leave by changing its headers, at the price that nobody can log in once it is reached until the window ends (sessions and API tokens keep working)
  - `/api/tokens/validate` (POST): 10 attempts / 15 min per IP (separate scope), neutralizes the brute-force oracle
  - `/api/admin/session` (GET): same `token-validate` scope when a token is supplied
- **Client-IP detection**: `extractClientIp()` (rate-limit key and access-log IP) reads `X-Forwarded-For` (first entry) / `X-Real-IP` only when `TRUST_PROXY=1` (or `=true`) -- both are plain client headers otherwise. Without it `getClientIp(req, scope)` keys the `login` bucket by a best-effort peer address: the last `X-Forwarded-For` entry, which Next.js fills from the socket when the client sends none and which a client that does send one controls. That keeps honest clients apart and is never the only limit on `login` (ceiling above). `token-validate` / `logout` get a per-request random key without `TRUST_PROXY`, i.e. no limit, and so does any request without a usable address -- never a shared bucket, which on `/api/admin/session` would lock every user's UI

## Input Validation (src/server/validation.ts)

- Zod schemas for all POST/PATCH API routes: `CreateStashSchema`, `UpdateStashSchema`, `CreateTokenSchema`
- Size limits per field: name (500), description (50K), tags (50 x 100 chars), metadata (50 keys), files (100 x 255 char filenames, 10MB content each), language (50 chars)
- Filename validation rejects path traversal characters (`/`, `\`, `..`, null bytes)
- Token scopes auto-deduplicated via `.transform()`
- `MAX_IMPORT_SIZE` (100MB) exported for the import route; `MAX_REQUEST_SIZE` (50MB) is one request over REST or MCP, all files of a stash together
- `readBody()` (`src/server/request-body.ts`) reads every body but the ZIP: `413` above the limit, `503` when what has arrived of bodies above 10 MB would take more than 100 MB together (`withBody()`, which the import uses as well), `413` when more than 10 MB of a body are JSON outside of strings. Call it after the token is checked; never `req.json()` or `req.text()`, which have no limit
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
- **Optional expiry (#819, migration 14):** `api_tokens.expires_at` is nullable, NULL = never expires -- the state of every token from before the migration and the default of a create without a lifetime, on purpose (no existing client is cut off; a default lifetime would be a behaviour change that needs the owner). `POST /api/tokens` takes `expiresInDays` (integer, 1 to `MAX_TOKEN_EXPIRY_DAYS` = 3650, `validation.ts`), a relative value so the expiry comes from the server clock alone; `TokenStore.createApiToken` turns it into the ISO timestamp and refuses a non-positive / non-finite value itself rather than issuing a never-expiring token. The single check is `TokenStore.validateApiToken` (`isExpired`): every auth path -- `checkScope` / `checkAdmin`, `/mcp`, `/api/tokens/validate`, `/api/admin/session` -- reads its result, and an expired token returns exactly what an unknown one does (`{ valid: false, scopes: [] }`), so no route can tell the two apart. An unparsable `expires_at` counts as expired (fail closed, like a corrupt `scopes` row). Validation stays a pure read: an expired row is **not** deleted (unlike an expired admin session) -- it stays in `GET /api/tokens` with its `expiresAt`, the GUI marks it "Expired", an admin deletes it. The expiry is fixed at creation; there is no update route. The GUI offers presets as chips (`TOKEN_EXPIRY_OPTIONS`, `components/api/api-data.ts`; "Never" preselected) and judges "expired" against the time the list was fetched, not a clock read during render
- Scopes: read, write, admin, mcp. `read < write < admin` is a ladder (`hasScope()` in `auth.ts`); `mcp` sits outside it as a **transport gate** for `/mcp` -- it grants no data access, and every MCP tool is authorized by `read`/`write` exactly like the REST routes

## Spec Architecture (Single Source of Truth)

- **`src/server/shared-text.ts`**: Shared text constants (`CLAWSTASH_PURPOSE`, `CLAWSTASH_PURPOSE_PLAIN`) used by OpenAPI and MCP spec
- **`src/server/tool-defs.ts`**: Single source of truth for all MCP tool definitions (name, description, Zod schema, return type). Consumed by mcp-server.ts, mcp-tools.ts, mcp-spec.ts, and `/api/mcp-tools`
- **`src/server/agent-guide.ts`**: Single source of truth for the operational agent guidance -- limits (imported from validation.ts / the stores, never retyped), the endpoint map, the shared prose blocks (when to store, workflow, conventions, errors, maintenance), the compact MCP `instructions`, the SKILL.md (`GET /api/agent-skill`, MCP resource `clawstash://guide/skill`) and `/llms.txt`. mcp-spec.ts builds the onboarding guide from the same blocks; `get_server_info` returns the same limits + endpoints as JSON. Also home of `memoizeByBaseUrl`. Rule: new agent-facing prose goes here once, the surfaces only frame it -- and every number in it is an import
- **`src/server/mcp-spec.ts`**: Uses Zod's own `z.toJSONSchema()` (target `openapi-3.0`) to auto-convert Zod schemas from tool-defs.ts to JSON Schema for the spec output. Pulls data types from OpenAPI. No hand-written JSON Schema.
- **`src/server/openapi.ts`**: Uses `CLAWSTASH_PURPOSE_PLAIN` from shared-text.ts for `info.description`
- **`src/components/api/api-data.ts`**: Contains only frontend-specific helpers (scope labels, config builders, `getRestConfigText()` which derives endpoints from OpenAPI JSON). No hardcoded tool or endpoint lists -- those come from the server.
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
- `getTagGraph()` method wraps `/api/stashes/graph` endpoint (supports tag, depth, min_weight, min_count, limit params)

## State Management (src/App.tsx)

- Simple React state (no external state lib)
- Login gate: shows `LoginScreen` when `ADMIN_PASSWORD` is set and user not authenticated
- Admin session token stored in localStorage for remember-me
- View modes: `home | view | edit | new | settings | graph`
- URL routing via `pushState` / `popstate`: `/stash/:id`, `/stash/:id/edit`, `/stash/:id/graph`, `/new`, `/settings`, `/settings/<section>` (`utils/settings-route.ts`), `/graph`
- Stash list loaded via `useEffect` with search/filter dependencies
- Tags loaded separately from stashes (stable callback, refreshed on save/delete)
- Tag filter state (`filterTag`) shared between Sidebar dropdown and Dashboard tag clicks
- Archive filter state (`showArchived`): when false (default), archived stashes are hidden from listings; toggle in sidebar and dashboard header
- Recent tags (`recentTags`) tracked in App.tsx, persisted to `clawstash_recent_tags` in localStorage (max 3, auto-cleaned against current tags list)
- Layout persisted to localStorage
- Settings navigation integrated into sidebar (section state in App.tsx), default section: 'welcome' (Admin Dashboard)
- Logout button in sidebar footer (only shown when auth is required)
- SSR safety: `getStoredPreference`, `getStoredAdminToken`, `getInitialRoute` guard against `window` being undefined
- Mobile sidebar: `sidebarOpen` state controls slide-in overlay sidebar on mobile (< 640px); navigation actions auto-close sidebar; hamburger menu + mobile header shown only on mobile via CSS
- Sidebar width: `sidebarWidth` state is published as the `--sidebar-width` custom property on the app root and dragged by `<SidebarResizer>`; persisted via `utils/sidebar-width.ts`. It is adopted from localStorage in a mount effect, **not** in the state initializer -- an initializer read would put a hydration mismatch on the root element. Mobile ignores the variable (fixed-width overlay).

## Footer (src/components/Footer.tsx)

- Build info fetched at runtime via `useEffect` from `/api/version` endpoint
- Build info includes: git branch, commit hash (short), build date (ISO string)
- Version displayed as date-based format `vYYYYMMDD-HHMM` (derived from build date)
- Build details (branch, commit, date) shown on the right side when toggled, next to GitHub link
- Mobile: build details shown in separate panel below footer row

## Graph Viewer (src/components/GraphViewer.tsx + graph/graph-utils.ts)

- Force-directed tag graph visualization using HTML Canvas (no external graph library)
- Nodes represent tags, sized by usage count; edges represent tag co-occurrence across stashes
- **ForceAtlas2-inspired physics**: degree-proportional gravity, 1/dist repulsion (longer-range than 1/dist^2), cross-cluster repulsion boost, weight-proportional edge attraction with log-scaled ideal distance, velocity damping + speed cap
- Interactive: drag nodes, pan canvas, zoom (scroll wheel with cursor-relative zoom)
- **Cluster-aware layout**: Initial placement groups nodes by cluster (sectors for multi-cluster, circle for single); hub nodes (highest degree) placed at cluster center; cluster cohesion force pulls nodes toward their group centroid during simulation
- **Cluster coloring**: Connected component detection (union-find) assigns distinct colors to tag groups; 8-color palette for dark backgrounds; falls back to single green when only 1 cluster
- **Count badges**: Usage count displayed inside node circles (when radius >= 10)
- **Glow effect**: Top 20% tags by usage count get radial gradient glow behind node
- **Edge styling**: Dashed lines for weak connections (weight <= 2), solid for strong; thickness/opacity scales with weight; weight labels shown at high zoom (> 1.5x)
- **Zoom-dependent labels**: Low zoom (< 0.7x) hides all labels except hovered; normal shows tag name; high zoom (> 1.5x) shows "tag (count)"
- **Node click popup**: Click opens floating dialog (not navigation) showing tag name, usage count, top 5 connected tags with weights, top 3 stashes using tag; actions: "Filter Dashboard" (navigate to filtered home) and "Focus Graph" (server-side subgraph)
- **Focus mode**: Server-side graph filtering via `api.getTagGraph({ tag, depth })` with BFS depth traversal (1-4); depth controls (+/-) in header; clear button returns to full graph
- Hover highlights connected nodes and edges
- Graph icon button in sidebar header (next to ClawStash logo) for quick access
- Reset button rebuilds graph with fresh cluster-based layout (or clears focus mode)
- Popup closes on: click outside, Escape key, click another node
- HiDPI/Retina support via devicePixelRatio scaling
- Empty state shown when no tags exist

## Search Overlay (src/components/SearchOverlay.tsx)

- Ctrl/Cmd+K (or Alt+K, the original binding) opens a centered search overlay from anywhere (similar to GitHub's command palette)
- Global `keydown` listener in App.tsx toggles `searchOpen` state
- Debounced search (200ms) using the existing `api.listStashes()` endpoint with limit of 12 results
- Keyboard navigation: Arrow Up/Down to move selection, Enter to open stash, Escape to close
- Mouse: click result to open, click backdrop to close
- Shows stash name, description preview (truncated to 100 chars), tags (max 3 + overflow count), file count, relative time
- Shortcut badge in the sidebar search input as discoverability hint -- `useQuickSearchHint()` labels it `⌘K` on Apple platforms, `Ctrl+K` elsewhere
- Accessible: `role="dialog"`, `aria-label`, focus management (auto-focus input on open)
- Resets state (query, results, active index) on each open

## Stash Viewer TOC (src/components/StashViewer.tsx)

- **Table of Contents** for stashes with 2+ markdown files, or a single markdown file with at least `SINGLE_FILE_TOC_MIN_HEADINGS` (3) h1-h3 headings: collapsible panel above file list in the Content tab
- TOC shown only while a markdown file is rendered (not in Raw view)
- **File-level entries**: Click to smooth-scroll to the file container (uses `id="stash-file-{index}"` on `.viewer-file` divs)
- **Heading entries**: Extracts h1-h3 headings from rendered markdown HTML via `extractHeadings()` (DOMParser-based)
- **Cross-file heading disambiguation**: `renderMarkdown(content, idPrefix)` prepends `f{index}-` prefix to heading IDs when the stash holds 2+ markdown files, preventing collisions across files. A lone markdown file keeps unprefixed ids even with a TOC, so shared `#heading` links keep resolving — which is why TOC links hand `scrollToId` the owning file index instead of parsing it out of the id
- Heading extraction runs inside the `renderedContent` useMemo alongside markdown rendering (single DOMParser pass per file, cached); a lone markdown file whose rendered HTML holds fewer h1-h3 tags than the threshold (`countHeadingTags`) skips it
- Collapsible via chevron toggle (`tocExpanded` state, default expanded)
- Accessible: `<nav aria-label="Table of contents">`, semantic anchor links with `href`

## Stash Editor (src/components/editor/)

- Split into focused sub-components: `StashEditor.tsx` (main form), `FileCodeEditor.tsx`, `TagCombobox.tsx`, `MetadataEditor.tsx`
- Code editor: `react-simple-code-editor` with PrismJS syntax highlighting
- Language-aware highlighting: auto-detected from file extension via `src/languages.ts`
- Tag Combobox: search/select existing tags, free-type new tags, displayed as pills below input
- Metadata Key-Value Editor: add/remove entries, key suggestions from existing stashes, expand/collapse (first 3 visible)
- Auto-filename: first file name auto-syncs with stash name during creation (until manually edited)
- `MetadataEditor` exports `metadataToEntries()` and `entriesToMetadata()` conversion helpers
- File import: the Files section is a drop zone and carries an "Import Files" button (hidden `<input type="file" multiple>`). Reading + rejection live in `utils/file-import.ts`; a single untouched blank row is replaced rather than kept above the import, and importing sets `firstFileManuallyEdited` so the stash-name auto-fill stops rewriting row 1. Every refused file is named with its reason in the panel above the rows.

## Crash Guard (src/components/ErrorBoundary.tsx)

- Class boundary wrapping `<App/>` in `src/app/OldApp.tsx`, which both pages reach through `src/app/Gate.tsx` -- without it a render-time throw unmounts React to a blank page
- Fallback offers the three real recoveries: reset the boundary state ("Try again"), `location.reload()`, and `location.assign('/')`; the stack sits behind a collapsed `<details>`
- `componentDidCatch` logs to the browser console only -- there is no client error-reporting endpoint, and adding one would be a new interface

## API Management (src/components/api/)

- Split into focused sub-components: `ApiManager.tsx` (tab container), `TokensTab.tsx`, `RestTab.tsx`, `McpTab.tsx`, `SwaggerViewer.tsx`
- `api-data.ts` contains only frontend-specific helpers (scope labels, config builders). No hardcoded tool/endpoint lists.
- `ApiManager` orchestrates tab state and lazy-loads OpenAPI/MCP spec/tools data from server
- `SwaggerViewer` handles external Swagger UI script loading with error fallback
- Clipboard operations use shared `copyToClipboard()` utility from `src/utils/clipboard.ts`

## Hooks (src/hooks/)

- **useClipboard.ts**: Clipboard hooks with 3-state feedback (idle/copied/failed)
  - `useClipboardBase<T>()`: Internal generic base hook (state + timeout + cleanup)
  - `useClipboard()`: Single copy button -- returns `{ status, copied, copy }`
  - `useClipboardWithKey()`: Multiple copy buttons in lists -- returns `{ copy, isCopied(key), isFailed(key) }`
- **useClickOutside.ts**: `useClickOutside(ref, callback, enabled?)` -- closes dropdowns on outside clicks. Used by Sidebar (tag filter), TagCombobox, MetadataEditor.
- **useCodeBlockCopy.ts**: One delegated click handler for the copy buttons inside rendered-Markdown blobs -- returns `{ handleClick, announcement }`. `handleClick` is referentially stable (state in refs) so it can be passed into the `MarkdownBody` memo. See "Markdown Code Copy" below.

## Shared Utilities (src/utils/)

- `clipboard.ts`: `copyToClipboard()` with modern Clipboard API + fallback for non-HTTPS
- `file-import.ts`: reads picked / dropped files into editor rows -- `readImportedFiles()` plus the pure `sanitizeImportedFilename()` (basename only, no path separators / `..` / control characters, exactly what the server's `isValidFilename()` accepts); text vs. binary is `decodeTextBytes()` in `binary.ts` (UTF-8 / UTF-16 BOM, else valid UTF-8 without NUL, else Windows-1252 for a `TEXT_FILE_EXTENSIONS` name without NUL; anything else is stored as base64). Oversized files are rejected before the read when the byte size exceeds `3 * maxContentLength`, and exactly after decoding otherwise.
- `sidebar-width.ts`: persisted sidebar width (`clawstash-sidebar-width`) -- `clampSidebarWidth()` (200-520px, rounds, falls back to the default on a non-finite value), `loadSidebarWidth()`, `saveSidebarWidth()`
- `format.ts`: `formatDate()`, `formatDateTime()`, `formatRelativeTime()` -- centralized date formatting used by Sidebar, StashViewer, StashCard, TokensTab
- `code-copy.ts`: Copy-button scaffold for fenced code blocks in rendered Markdown -- `wrapCodeBlockWithCopy()` (markup), `findCodeCopyTarget()` (click resolver; copies only from a renderer-shaped block -- `div.code-block > pre > code` holding only text and Prism `<span>`s with at most `class` / `title` -- and refuses anything else, because raw HTML can forge the scaffold with text that is in the DOM but not on screen), `setCodeCopyState()` (transient feedback). See "Markdown Code Copy" below.
- `markdown.ts`: `renderDescriptionMarkdown(content, { codeCopyButtons? })` -- renders stash descriptions as sanitized Markdown HTML (Marked + DOMParser sanitization, external links in new tab). Used by StashViewer (with copy buttons) and StashCard (without -- the card is a clamped teaser with no handler attached).
- `markdown-classes.ts`: class allowlist applied by `sanitizeHtml()` -- raw HTML in Markdown keeps a `class` only if a Markdown renderer emits it, on the element and in the position the renderer uses (`code-block`, `code-copy-btn`, `code-copy-icon`, `heading-anchor`, `mermaid-placeholder`, `language-*` on `<code>`, `token` + the Prism token names `app.css` styles). Everything else is dropped so stash content cannot borrow app CSS (#819). A new class in renderer output, or a new `.token.<name>` rule in `app.css`, needs an entry there -- `markdown-classes.test.ts` pins the token list against the stylesheet.
- `mermaid.ts`: `renderMermaid(code, theme?)` -- lazy-loads the `mermaid` lib via dynamic `import()`, always with `securityLevel: 'strict'`, dark unless a `theme` is given, returns `{svg?, error?}` (no throw). Shared by `<MermaidDiagram>` (`.mmd` files) and the inline ` ```mermaid ` markdown hydration effect in StashViewer.

## Mermaid Rendering (src/utils/mermaid.ts, src/utils/mermaid-hydrate.ts, src/components/MermaidDiagram.tsx, src/components/MarkdownBody.tsx)

- `mermaid` npm lib is lazy-loaded via dynamic `import()` on first use -- kept out of the initial bundle (Next.js auto-code-splits dynamic imports)
- Single shared render entry point: `renderMermaid(code, theme?)` returns `{svg?, error?}`. `theme` covers look, colours and font only; `securityLevel: 'strict'` and `startOnLoad: false` are not the caller's to set, and every SVG goes through `sanitizeSvg()`
- **Renders are serialized globally** (`renderChain` promise in `mermaid.ts`): Mermaid keeps mutable global state for the duration of a `render()`, so overlapping calls corrupt each other into blank/broken SVGs. At most one render runs at a time, app-wide.
- **Two render paths sharing the util:**
  - Standalone `.mmd` / `.mermaid` files -> React component `<MermaidDiagram>` rendered directly in `StashViewer` (SVG held in component state)
  - Inline ` ```mermaid ` blocks in Markdown -> marked custom `code` renderer emits `<div class="mermaid-placeholder" data-mermaid-source="BASE64">`. The rendered blob is wrapped in `<MarkdownBody html={…}>` (a `React.memo`) and `hydrateMermaidPlaceholders(root)` (`mermaid-hydrate.ts`) is called from a `useEffect` in `StashViewer` to fill each placeholder. The surrounding HTML stays a single `dangerouslySetInnerHTML` blob so nested `<table>` side-by-side layouts survive.
- **The `MarkdownBody` memo is load-bearing for F5 (#286).** StashViewer re-renders many times during a full page load; React re-applies the blob's `dangerouslySetInnerHTML` on each re-render, tearing down + recreating the `.mermaid-placeholder` nodes (and any hydrated SVG). The final re-apply landed after the hydration effect, so diagrams were blank on F5 / direct URL (fine via SPA nav, which is idle). Memoising the blob on its (stable) HTML string applies it once so the placeholders survive. **Do not remove the memo.** Verified with a real headless-browser repro and guarded by `MarkdownBody.test.tsx`.
- **Inline hydration is also orphan-proof (defence in depth).** `hydrateMermaidPlaceholders` claims each placeholder **synchronously** (`data-mermaid-rendered`, so re-entrant calls skip in-flight nodes) and writes the SVG when the lazy render resolves, guarded **only by `document.contains(el)`** — never by a React-effect `cancelled` flag. **Do not** render inline blocks via React components portaled into the placeholder nodes — React re-creates a `dangerouslySetInnerHTML` subtree on every parent re-render, which detaches the portal (verified; tried and reverted).
- File extensions `.mmd` / `.mermaid` registered in `src/server/detect-language.ts` (server-side persistence) and `src/languages.ts` (frontend display + `RENDERABLE_LANGUAGES` set)
- Errors render inline as `.mermaid-error` blocks (red border, message + source echoed) -- no app crash
- Raw / Preview is the viewer's per-file toggle (`renderOverrides`; Mermaid is part of `RENDERABLE_LANGUAGES`)
- Theme: `src/components/` is dark-only and passes none, which means `theme: 'dark'`. Mermaid takes its theme from `initialize()` for every render after it, so `applyTheme()` runs inside the render chain and initializes again only when a diagram asks for other colours than the one before. A diagram already drawn keeps its colours: the caller renders it again. Inline blocks do that by themselves -- `hydrateMermaidPlaceholders(root, themeOf?)` stores the theme in the claim attribute and draws again in place when it differs. The hydration effect re-runs on `renderedContent` / `renderOverrides` / `activeTab` / `collapsedFiles` / `maximizedFileId`.
- **Zoom/pan toolbar** for the standalone `.mmd` viewer (`MermaidDiagram` component): + / - / Fit / 1:1 / Reset / Fullscreen buttons, current zoom % display, mouse-wheel zoom with Ctrl/Cmd modifier, pinch zoom on touch, drag to pan. Keyboard shortcuts (`+` / `-` / `0` / `f` / `Esc`) when the viewer has focus or is fullscreen. Initial render auto-fits to width; persistent zoom per stash file via `localStorage["clawstash_mermaid_zoom_${stash.id}:${filename}"]`. Powered by `react-zoom-pan-pinch`. Inline ` ```mermaid ` blocks in Markdown intentionally stay as static SVGs (separate DOM hydration path; small diagrams in practice).

## Markdown Code Copy (src/utils/code-copy.ts, src/hooks/useCodeBlockCopy.ts)

- Every fenced code block in rendered Markdown carries a hover/focus copy button. Surfaces: file Markdown preview (`MarkdownBody`) and the stash description in `StashViewer` (top + Details tab). Dashboard cards deliberately opt out (`renderDescriptionMarkdown` without `codeCopyButtons`) -- two-line clamped teaser, no handler attached, a button there would be dead.
- **The button markup is part of the HTML blob, not hydrated afterwards.** The `code` renderer wraps its `<pre>` via `wrapCodeBlockWithCopy()`. Nodes _added_ to a `dangerouslySetInnerHTML` subtree by an effect are torn down whenever React re-applies the blob (#286) -- emitting the button with the block makes them inseparable. (Mermaid must hydrate because an SVG cannot be produced synchronously at render time; a static button can.)
- **Clicks run through ONE delegated React handler** per container (`useCodeBlockCopy`), resolved by `findCodeCopyTarget()`: the buttons carry no `on*` handler (the sanitiser strips those anyway) and there is no React element per button to attach to. Copy text comes from the block's `pre code` `textContent` (trailing newline stripped), so highlighting markup never affects fidelity.
- **The icon is a CSS mask** (`--icon-copy` / `--icon-check` / `--icon-x` in `:root`, applied via `.code-copy-icon`), not an inline `<svg>`: `sanitizeHtml` strips SVG/foreign content from Markdown output. Glyphs mirror `components/shared/icons.tsx`.
- Feedback (`data-copy-state="copied|failed"` + title swap) is written straight to the DOM -- the button is not React-owned and the state is transient (`COPY_TOAST_DURATION_MS`). Status is announced through an `aria-live` region that lives OUTSIDE the memoised blob, so status updates cannot re-apply it.
- UX contract: hidden at rest, revealed on block hover / `:focus-visible` / while showing feedback; permanently visible under `@media (hover: none)`; `.code-block > pre` reserves `padding-right` so the button never covers code, including at max horizontal scroll. Empty fences get no button.

## File Attachments & Encoding (#802, src/server/file-encoding.ts, src/utils/binary.ts)

- Per stash file: `attachment` (UI shows a file card, never renders), `encoding` (`utf8` | `base64`; base64 forces `attachment`), server-managed `updated_at` (kept when filename, content, language, attachment and encoding are unchanged on update). Version files carry `attachment` + `encoding`. Columns come from migration 12, not `INITIAL_SCHEMA_SQL`.
- Server rules live in `file-encoding.ts` only: base64 check + canonical form (whitespace stripped, padded), decoded size (JS + SQL), input normalisation, what FTS may index (never base64 content), raw-route content types (SVG/unknown → `application/octet-stream`, always `Content-Disposition: attachment` for base64). `size` / `total_size` = decoded bytes for base64. The index `idx_stash_files_info` (migration 18) holds the very expression of `fileSizeSql()`, so that lists need not read the files: changing the expression needs a new index.
- Backup hash includes `attachment` / `encoding` only when they differ from the defaults, so pre-#802 stashes hash unchanged and do not re-sync.
- Client: `src/utils/binary.ts` (decode, size, `decodeTextBytes`, `readFileForStash`, `toTextFile` / `toBinaryFile` behind the editor's per-file Binary toggle, `downloadStashFile`) is shared by viewer, editor and version views — every file download goes through `downloadStashFile`.
- HTML preview (`src/components/viewer/HtmlPreview.tsx`): `sandbox="allow-same-origin"` **without** `allow-scripts` so the parent can measure the framed page's height; never add `allow-scripts` next to it. A grow guard stops observing after repeated growth (`min-height: 100vh` pages).

## Language Utility (src/languages.ts)

- Maps file extensions to PrismJS grammar keys (65+ extensions, 30+ languages)
- `highlightCode(code, language)`: PrismJS highlighting with safe HTML-escape fallback
- `detectLanguageFromContent(content)`: Heuristic content-based language detection (HTML, XML, JSON, Markdown)
- `isRenderableLanguage(lang)`: Check if a language supports rendered preview (markdown, markup/HTML)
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
- **Module layout:** `github-client.ts` (device flow + REST + Git Data), `backup-service.ts` (sync engine: hash diff, commit planning, LWW retry on 422), `backup-scheduler.ts` (globalThis-singleton: interval timer, 10 s mutation debounce, serialized run queue), `backup-crypto.ts` (AES-256-GCM token at rest + `redactSecrets`), `device-sessions.ts` (in-memory pending logins, device code stays server-side).
- **Persistence:** migration v10 adds `app_settings` (generic KV — settings JSON, encrypted token, connection, health), `backup_state` (per-stash hash/state/commit, intentionally NO FK so deletions survive until mirrored), `backup_log` (capped at 500 rows), and `stashes.backup_enabled`.
- **Mutation events:** `ClawStashDB.setMutationListener()` fires after successful create/update/delete/archive/import transactions (covers REST + MCP HTTP + import; stdio MCP is a separate process and is caught up by hash diffing on the next scheduled run). Listener errors are swallowed.
- **Idempotence:** `computeStashContentHash()` excludes version/timestamps; a run with no changes makes zero GitHub calls and logs `skipped`.
- **Boot:** `src/instrumentation.ts` (`register()`, nodejs runtime only) starts the scheduler so scheduled syncs run without any incoming request (and the knowledge builder).
- **Repo layout:** `<prefix>/<stash-id>/stash.json` (envelope) + `<prefix>/<stash-id>/files/<filename>` (raw) + `<prefix>/INDEX.md` (regenerated in the final commit of a run).
- **Routes:** `src/app/api/backup/*` — settings/token/device (admin), sync (write), status/log (read). Shared response builder in `src/app/api/backup/_helpers.ts`. The token never appears in any response; stored errors are redacted at write time.
- **UI:** `src/components/settings/BackupSection.tsx` (+ ConnectCard/ActivityCard) and `src/components/StashBackupControls.tsx` (viewer status bar; renders nothing when unconfigured).

<!-- Generated by claude-code-optimizer v1.56.0 -->
