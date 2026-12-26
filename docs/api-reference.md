# REST API Reference

ClawStash exposes a REST API for programmatic access. All endpoints are served from the same origin as the web GUI.

## Authentication

All endpoints require a Bearer token when `ADMIN_PASSWORD` is set:

```bash
curl -H "Authorization: Bearer cs_your_token" http://localhost:3000/api/stashes
```

See [authentication.md](authentication.md) for token creation and scopes.

> The MCP endpoint (`POST /mcp`) is authorized the same way: the `mcp` scope only opens the
> transport, and each MCP tool then requires `read` or `write` exactly like its REST
> equivalent — see [mcp.md → Scopes](mcp.md#scopes).

## Endpoints

### Stashes

| Endpoint                               | Method | Description                                                                                           |
| -------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| `/api/stashes`                         | GET    | List stashes (`?search=&tag=&archived=&page=&limit=`, more under [List parameters](#list-parameters)) |
| `/api/stashes`                         | POST   | Create a stash                                                                                        |
| `/api/stashes/:id`                     | GET    | Get a single stash with all files                                                                     |
| `/api/stashes/:id`                     | PATCH  | Update a stash                                                                                        |
| `/api/stashes/:id`                     | DELETE | Delete a stash                                                                                        |
| `/api/stashes/:id/files/:filename/raw` | GET    | Raw file content                                                                                      |
| `/api/stashes/:id/access-log`          | GET    | Access log (`?limit=`)                                                                                |
| `/api/stashes/stats`                   | GET    | Storage statistics                                                                                    |
| `/api/stashes/:id/related`             | GET    | What belongs to a stash and why                                                                       |
| `/api/stashes/activity`                | GET    | Reads and writes by day, caller and stash (`?days=`)                                                  |
| `/api/stashes/tags`                    | GET    | All tags with counts                                                                                  |
| `/api/stashes/metadata-keys`           | GET    | All unique metadata keys                                                                              |
| `/api/stashes/graph`                   | GET    | Tag relationship graph (`?tag=&depth=&min_weight=&min_count=&limit=`)                                 |
| `/api/stashes/graph/stashes`           | GET    | Stash relationship graph                                                                              |
| `/api/overview`                        | GET    | Main stashes, their ties and what changed (`?since=`)                                                 |
| `/api/seen`                            | GET    | Date up to which changes have been seen                                                               |
| `/api/seen`                            | PUT    | Mark changes as seen (`write` scope)                                                                  |

> **Short IDs**: wherever a stash ID is taken, its first characters are enough (at least 8) as long as only one stash starts with them. That covers `:id` in every route here, `ids=`, the `to` of a link, and `stashId` of the backup routes. If several stashes start with it the answer is `400` and asks for more characters; it never picks one.

> **`?archived=` query param**: only the literal strings `true` and `false` are honored. Any other value (e.g. `?archived=1`, `?archived=yes`) is rejected with `400 Bad Request` and `{ "error": "Invalid 'archived' value. Use 'true' or 'false'." }`. Omit the parameter entirely to get active **and** archived stashes (the web GUI passes `archived=false` itself; `/api/stashes/tags` excludes archived stashes by default).

> **Archived stashes in listings**: `/api/stashes/tags` and `/api/stashes/graph/stashes` exclude archived stashes by default, matching the default `/api/stashes` behaviour. Pass `?include_archived=true` to either one to get the legacy "count everything" result. On the stash graph this also applies to `total_stashes`, so the returned total always describes the same population as `nodes`.

> **Raw file route response header**: `/api/stashes/:id/files/:filename/raw` returns `Content-Disposition: inline; filename*=UTF-8''…` for text files so non-ASCII filenames are preserved when downloaded. Base64 files are served as their **decoded bytes** with `Content-Disposition: attachment` and a `Content-Type` from the extension (`png`, `jpg`/`jpeg`, `gif`, `webp`, `pdf`, `zip`, `gz`, `tar`, `json`, `txt`); everything else — SVG included — is `application/octet-stream`, always with `X-Content-Type-Options: nosniff`.

#### Search

`?search=` looks in name, description, tags, filenames and file content. A match in the name ranks highest. The answer has the plain list's fields plus:

| Field                | Meaning                                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `query`              | The search as sent                                                                                                                                                                                      |
| `match`              | `all`: every hit holds every word. `any`: no stash holds all of them, these hold at least one. Absent when the search has no searchable word                                                            |
| `stashes[].places`   | Where the words stand, best first: `{ file, line, heading, text }`, with `line` counted from 1 in the stored file. Absent when only name, description, tags or filenames match                          |
| `stashes[].snippets` | Match highlights by field (`**…**`)                                                                                                                                                                     |
| `rows`               | First page only: up to two rows of Markdown tables that answer the search, `{ id, name, sign, file, line, section, head, cells, updated, ended }`. Absent without any. They follow `tag` and `archived` |

`limit` is 20 by default for a search. Of the parameters below a search takes `since` only, because hits come by relevance.

#### List parameters

Without any of these the answer is the plain list, newest update first. One of them is enough to add the fields of the next table to every item, and `next` to the answer. The limit is then 50 by default and 200 at most.

| Parameter  | Meaning                                                                                                                                                                                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ids=`     | Only these stashes: up to 100 IDs, separated by commas. Unknown ones are left out, an ambiguous one is a `400`, an empty value finds nothing                                                                                                                                                       |
| `ended=`   | `true` or `false`. Ended means archived, replaced by another stash, or named so (`[archived]`, `[deprecated]`, …)                                                                                                                                                                                  |
| `since=`   | A date, or `seen`. Items changed since then carry `change`; it does not filter                                                                                                                                                                                                                     |
| `changed=` | `true` or `false`: only what changed since `since` (`seen` when omitted), or only the rest                                                                                                                                                                                                         |
| `sort=`    | `updated` (default), `changed`, `created`, `name`, `sign`, `size` or `reads`. `changed` is `changed_at`, the newest file date; `updated` also moves with a new name or new tags. `sign` is the short name; names sort without regard to case and with numbers in order (`Note 2` before `note 10`) |
| `dir=`     | `asc` or `desc`; default `asc` for `name` and `sign`, else `desc`                                                                                                                                                                                                                                  |
| `after=`   | `next` of the page before, which also carries its order. Unlike `page=` it loses and repeats nothing while others write                                                                                                                                                                            |

A date is ISO 8601: a day (`2026-03-01`, from midnight UTC) or a moment with its zone. A value that cannot be used is a `400` that names the parameter.

| Field on each item | Meaning                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sign`             | Short name: what differs from the other names                                                                                                                              |
| `state`            | What is true now, in one sentence                                                                                                                                          |
| `state_by`         | `agent`: written by an agent. `page`: the first sentence of the page                                                                                                       |
| `changed_at`       | Newest change of one of its files                                                                                                                                          |
| `reads`            | How often it was read                                                                                                                                                      |
| `ended`            | See above                                                                                                                                                                  |
| `belongs`          | The stash it hangs on: `{ id, sign, why }` or `null`                                                                                                                       |
| `change`           | With `since` or `changed`, when it changed: `{ kind, at, from, to, values, more, state, main, file, line, … }`. `values` names up to three values as `{ label, old, now }` |

#### State and links

Create and update take two fields that say what the content alone does not:

| Field   | Input                                                                                                                                                                    | In the answer                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `state` | One sentence on what is true now, up to 500 characters. Kept in `metadata.state` and wins over it; `""` removes it                                                       | `state`, absent without one                                                 |
| `links` | Up to 20 `{ "to": "<stash-id>", "as": "part_of" \| "see" \| "replaces" }`. Replaces the whole set, like tags; `[]` removes all. A stash that is replaced counts as ended | `links` with the full `to` and the `name` of the target, absent without any |

- **No new version**: a PATCH with only `state`, `links`, `archived` or `backup_enabled` keeps `version`, `updated_at` and the file dates. The access log shows `state` or `links` instead of `update`, and nothing when both were stored already. The exception is a stash whose `metadata.state` holds something other than text: replacing that is a content change.
- Links are not part of a version, so a restore leaves them alone.
- A link to an unknown or ambiguous stash, to the stash itself, or two links to the same stash are a `400` that names the ID. Nothing is stored then, the other fields included.
- When a version was written, the answer also has `related` (up to five stashes that belong to it, with the reason) and `check`: other stashes that name a lower version of something just written, as `{ id, name, says, file, line }`. `check` is a hint to look there. It cannot tell an outdated text from a second installation.

#### What belongs together, what changed

- **`GET /api/stashes/:id/related`** answers `{ related, total, belongs, changed }`. `related` holds up to 18 stashes, running ones first, each with `why`, `weight` (0 to 1) and `by` (`agent` for a link, else `text`). It does not count as a read.
- **`GET /api/overview`** answers with up to 20 main stashes (`mains`) and what hangs on them, the ties between them (`lines`), what hangs on none (`loose`), and what changed since a date. While the index is being built, after an update or an import, `ready` is `false` and only totals, changes and tags are filled.
- **`GET /api/seen`** answers `{ until, since }`. `until` is `null` until it is set; "changed" then counts from seven days ago, which `since` shows.
- **`PUT /api/seen`** takes `{ "until": "<date>" }`, or `null` to remove it, and answers with `previous`, which undoes it. Send `as_of` of the overview that was looked at, so that a change made meanwhile stays unseen. A date in the future is a `400`. There is one value for the whole store.
- **`GET /api/stashes/activity`** covers 30 days by default and 90 at most, today included. `clients` names each caller by the label of its token.

> **Access log**: each entry of `/api/stashes/:id/access-log` has `client`, the label of the API token that called. It is `null` for a login session, in open mode and on entries written before this field existed. Both routes need `read`, so whoever may read stashes also sees the labels.

> **Statistics**: `/api/stashes/stats` also names what could be tidied: `with_state` (stashes whose state an agent wrote), `named_ended` (`{ id, name }` of stashes named as ended but not archived) and `similar_tags` (groups of tags that differ only in case, separators or a plural s).

#### File fields

Every file in `files[]` carries these fields (create / update accept the first two; `updated_at` is read-only):

| Field        | Type                   | Default  | Meaning                                                                                                                                                                                                                                                                                                                                       |
| ------------ | ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `encoding`   | `"utf8"` \| `"base64"` | `"utf8"` | How `content` is encoded. `base64` = standard base64 of arbitrary bytes (images, PDFs, archives): alphabet `A-Z a-z 0-9 + /`, `=` padding optional, spaces / tabs / line breaks are ignored and stripped. Anything else is rejected with `400` (`files[0].content: Content is not valid base64 …`). Stored canonical (no whitespace, padded). |
| `attachment` | boolean                | `false`  | Show the file as a plain attachment (name, size, download) instead of rendering / highlighting it. Always `true` for base64 files — the server forces it.                                                                                                                                                                                     |
| `updated_at` | ISO 8601 string        | —        | Server-managed: last change to this file. An update that resends a file with the same filename, content, language, `attachment` and `encoding` keeps its `updated_at`; changed and new files get the update time.                                                                                                                             |

- The content limit (10 MB of characters) applies to the base64 text, so a binary file can hold about 7.5 MB of bytes.
- `size` (and `total_size`) in list / meta responses is the **decoded byte count** for base64 files and the character count for text files.
- Base64 content is not full-text indexed — `?search=` never matches it; the filename still is. Base64 files get no auto-detected `language`.
- `GET /api/stashes/:id` returns base64 content as stored (base64 text); use the raw route to download the bytes.
- Version snapshots (`/versions/:v`, `/versions/diff`) carry `attachment` and `encoding` per file; a restore brings both back.

> **Unique filenames**: `files[]` must not contain two entries with the same filename (compared after trimming). Duplicates are rejected with `400 Bad Request` on both `POST /api/stashes` and `PATCH /api/stashes/:id` — and identically on the MCP `create_stash` / `update_stash` tools — because raw-file lookup resolves a name to exactly one file.

### Versions

| Endpoint                                     | Method | Scope | Description                                                       |
| -------------------------------------------- | ------ | ----- | ----------------------------------------------------------------- |
| `/api/stashes/:id/versions`                  | GET    | read  | List versions (descending). Optional `?limit=&offset=` paginate   |
| `/api/stashes/:id/versions/diff`             | GET    | read  | Compare two versions (`?v1=&v2=`)                                 |
| `/api/stashes/:id/versions/:version`         | GET    | read  | Get a specific version snapshot                                   |
| `/api/stashes/:id/versions/:version/restore` | POST   | write | Restore an old version — creates a NEW version with prior content |

> **Who and when**: each entry of the version list has `started_at`, when the version began, and
> `written_by`, who wrote it (`api`, `mcp`, `ui`, …). Both are `null` when unknown. The older
> `created_at` and `created_by` describe the write that _replaced_ the version.

> **Restore semantics**: restore is non-destructive. It writes a new version
> at the head whose content matches the snapshot you passed in `:version`;
> the older versions are kept. Therefore `?v=2` on a stash currently at v5
> produces a new v6 whose content equals v2, and v5 is still listed in
> history.

> **Retention**: version history is capped per stash by `STASH_VERSION_LIMIT`
> (default 200, `0` = unlimited). The oldest snapshots of a stash are dropped
> at the moment that same stash gets a new one — nothing is pruned in bulk and
> no migration deletes rows, so an upgrade alone removes nothing. Requesting a
> version that has aged out returns `404`. Every prune is logged. Details:
> [Deployment → `STASH_VERSION_LIMIT`](deployment.md#stash_version_limit--the-one-variable-that-deletes-data).

> **Archive semantics**: PATCH `/api/stashes/:id` with body `{ "archived": true }` (or
> `false`) flips the archive flag inside a single transaction without creating a new version.
> Pass `archived` alongside content fields (name/description/tags/metadata/files) to change
> both in one transaction.

### Tokens

| Endpoint               | Method | Auth       | Description                                                         |
| ---------------------- | ------ | ---------- | ------------------------------------------------------------------- |
| `/api/tokens`          | GET    | admin      | List API tokens (metadata incl. `expiresAt`, never the token value) |
| `/api/tokens`          | POST   | admin      | Create API token                                                    |
| `/api/tokens/:id`      | DELETE | admin      | Delete API token                                                    |
| `/api/tokens/validate` | POST   | any Bearer | Validate a Bearer token (per-IP rate-limited: 10 attempts / 15 min) |

> **Token expiry:** `POST /api/tokens` takes `label`, `scopes` and an optional
> `expiresInDays` (integer, `1`–`3650`, counted from creation). Without it — or with `null` —
> the token never expires. The response and every entry of `GET /api/tokens` carry
> `expiresAt` (ISO 8601 timestamp or `null`). An expired token is answered exactly like an
> unknown one (`403` on REST, `401` on `/mcp`, `valid: false` from `/api/tokens/validate`) and
> stays listed until it is deleted. Details: [authentication.md → Token Expiry](authentication.md#token-expiry).

### Admin

| Endpoint             | Method | Description            |
| -------------------- | ------ | ---------------------- |
| `/api/admin/auth`    | POST   | Login with password    |
| `/api/admin/logout`  | POST   | Invalidate session     |
| `/api/admin/session` | GET    | Check session status   |
| `/api/admin/export`  | GET    | Export all data as ZIP |
| `/api/admin/import`  | POST   | Import data from ZIP   |

> **`/api/admin/auth` rate limit.** 10 attempts per 15 minutes per client,
> and 50 per 15 minutes across all clients (`LOGIN_GLOBAL_MAX`, `0` = off);
> beyond either the answer is `429` with a `Retry-After` header, the correct
> password included. A successful login clears both counters. Which address
> counts as "the client" depends on `TRUST_PROXY` — see
> [deployment.md](deployment.md#environment-variables).

> **`/api/admin/import` semantics.** Wipes all stash data (`stashes`,
> `stash_files`, `stash_versions`, `stash_version_files`, `stash_relations`,
> `access_log`, `stashes_fts`). **Preserves** `admin_sessions` and
> `api_tokens` so the importing admin stays logged in and existing API
> integrations keep working against the freshly imported data. Foreign
> exports (a ZIP from a different server) therefore do NOT carry their
> tokens across — re-issue tokens / re-login on the target server if needed.
> The answer counts what was stored in `imported`: `stashes`, `files`, `versions`,
> `versionFiles`, `links`, `places` (on the map), and in `skipped` the `links` and `places`
> that could not be kept — see [backup.md](backup.md#zip-export-and-import).

### GitHub Backup

Mirror stashes into a GitHub repository — full guide: [backup.md](backup.md).

| Endpoint                      | Method | Auth  | Description                                                            |
| ----------------------------- | ------ | ----- | ---------------------------------------------------------------------- |
| `/api/backup/settings`        | GET    | admin | Current configuration, connection, health (never includes the token)   |
| `/api/backup/settings`        | PUT    | admin | Replace configuration (repo, branch, prefix, interval, delete mode, …) |
| `/api/backup/token`           | POST   | admin | Connect with a PAT (`{"token": "…"}`); verified, then stored encrypted |
| `/api/backup/token`           | DELETE | admin | Disconnect (remove stored token)                                       |
| `/api/backup/device/start`    | POST   | admin | Start the OAuth device-flow login (`{"clientId": "…"}` optional)       |
| `/api/backup/device/poll`     | POST   | admin | Poll a pending login (`{"sessionId": "…"}`)                            |
| `/api/backup/github/repos`    | GET    | admin | Repositories visible to the connected account                          |
| `/api/backup/github/branches` | GET    | admin | Branches of a candidate repo (`?owner=&repo=`)                         |
| `/api/backup/sync`            | POST   | write | Back up now (`{"stashId": "…"?, "force": bool?}`; empty body = all)    |
| `/api/backup/status`          | GET    | read  | Configuration summary, health, per-stash sync states (`?stashId=`)     |
| `/api/backup/log`             | GET    | read  | Recent sync log (`?stashId=&limit=`, max 200)                          |

> Per-stash opt-out: `PATCH /api/stashes/:id` with `{"backup_enabled": false}` excludes a stash
> from the mirror (its mirrored copy is removed on the next sync, subject to the delete mode).

> `stashId` may be a short ID. An ambiguous one is a `400` in all three routes that take it.

### System

| Endpoint              | Method | Description                                                                                                        |
| --------------------- | ------ | ------------------------------------------------------------------------------------------------------------------ |
| `/api/health`         | GET    | Health check (no auth required) — returns status, timestamp, database stats                                        |
| `/api/openapi`        | GET    | OpenAPI 3.0 schema (JSON)                                                                                          |
| `/api/mcp-spec`       | GET    | MCP specification (markdown)                                                                                       |
| `/api/mcp-onboarding` | GET    | MCP onboarding guide for AI agents (operational guide + full specification)                                        |
| `/api/agent-skill`    | GET    | SKILL.md for AI agents (Agent Skills format; also MCP resource `clawstash://guide/skill`)                          |
| `/llms.txt`           | GET    | Discovery index for agents that only know the host (llms.txt convention)                                           |
| `/api/mcp-tools`      | GET    | MCP tool summaries (JSON)                                                                                          |
| `/api/version`        | GET    | Current version + latest available + `upgrade` steps (build details and upgrade block need `read` when auth is on) |

## Examples

### Create a Stash

```bash
curl -X POST http://localhost:3000/api/stashes \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer cs_your_token" \
  -d '{
    "name": "Docker Setup",
    "description": "Production Docker Compose configuration",
    "tags": ["config", "docker"],
    "metadata": {"environment": "production", "owner": "devops"},
    "files": [
      {"filename": "docker-compose.yml", "content": "version: \"3\"..."},
      {"filename": "Dockerfile", "content": "FROM node:22-slim..."}
    ]
  }'
```

### List Stashes with Search

```bash
# All stashes (paginated)
curl "http://localhost:3000/api/stashes?page=1&limit=20" \
  -H "Authorization: Bearer cs_your_token"

# Full-text search
curl "http://localhost:3000/api/stashes?search=docker+compose" \
  -H "Authorization: Bearer cs_your_token"

# What changed since a date, by name, with the values that differ
curl "http://localhost:3000/api/stashes?since=2026-03-01&changed=true&sort=name" \
  -H "Authorization: Bearer cs_your_token"

# Filter by tag
curl "http://localhost:3000/api/stashes?tag=config" \
  -H "Authorization: Bearer cs_your_token"
```

### Update a Stash

```bash
curl -X PATCH http://localhost:3000/api/stashes/STASH_ID \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer cs_your_token" \
  -d '{
    "name": "Updated Name",
    "tags": ["config", "docker", "v2"],
    "files": [
      {"filename": "docker-compose.yml", "content": "updated content..."}
    ]
  }'
```

### Set a State and Links

```bash
# Makes no new version
curl -X PATCH http://localhost:3000/api/stashes/STASH_ID \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer cs_your_token" \
  -d '{
    "state": "Runs Caddy 2.10 since July; the old proxy is off.",
    "links": [{"to": "OLD_STASH_ID", "as": "replaces"}]
  }'
```

### Archive / Unarchive a Stash

```bash
# Archive a stash (hide from default listings)
curl -X PATCH http://localhost:3000/api/stashes/STASH_ID \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer cs_your_token" \
  -d '{"archived": true}'

# Unarchive (restore to active)
curl -X PATCH http://localhost:3000/api/stashes/STASH_ID \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer cs_your_token" \
  -d '{"archived": false}'

# List only archived stashes
curl "http://localhost:3000/api/stashes?archived=true" \
  -H "Authorization: Bearer cs_your_token"

# List only active (non-archived) stashes
curl "http://localhost:3000/api/stashes?archived=false" \
  -H "Authorization: Bearer cs_your_token"
```

### Get Raw File Content

```bash
curl http://localhost:3000/api/stashes/STASH_ID/files/docker-compose.yml/raw \
  -H "Authorization: Bearer cs_your_token"
```

### Store and Download a Binary File

```bash
# Upload: base64-encode the bytes and mark the file as base64
curl -X POST http://localhost:3000/api/stashes \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer cs_your_token" \
  -d "{\"name\": \"Screenshot\", \"files\": [{\"filename\": \"shot.png\", \"encoding\": \"base64\", \"content\": \"$(base64 -w0 shot.png)\"}]}"

# Download: the raw route returns the decoded bytes as an attachment
curl -o shot.png http://localhost:3000/api/stashes/STASH_ID/files/shot.png/raw \
  -H "Authorization: Bearer cs_your_token"
```

### Version History

```bash
# List versions (optionally paginate: ?limit=20&offset=0)
curl "http://localhost:3000/api/stashes/STASH_ID/versions?limit=20&offset=0" \
  -H "Authorization: Bearer cs_your_token"

# Diff two versions
curl "http://localhost:3000/api/stashes/STASH_ID/versions/diff?v1=1&v2=3" \
  -H "Authorization: Bearer cs_your_token"

# Restore a version (writes a NEW version with the old content; v5 remains)
curl -X POST http://localhost:3000/api/stashes/STASH_ID/versions/2/restore \
  -H "Authorization: Bearer cs_your_token"

# Archive a stash (does NOT create a new version)
curl -X PATCH http://localhost:3000/api/stashes/STASH_ID \
  -H "Authorization: Bearer cs_your_token" \
  -H "Content-Type: application/json" \
  -d '{"archived": true}'

# Unarchive
curl -X PATCH http://localhost:3000/api/stashes/STASH_ID \
  -H "Authorization: Bearer cs_your_token" \
  -H "Content-Type: application/json" \
  -d '{"archived": false}'

# Archive + edit name in one transaction (creates a new version because
# of the content change; archive flag flipped atomically)
curl -X PATCH http://localhost:3000/api/stashes/STASH_ID \
  -H "Authorization: Bearer cs_your_token" \
  -H "Content-Type: application/json" \
  -d '{"archived": true, "name": "Archived: My Stash"}'
```

## OpenAPI / Swagger

The full OpenAPI 3.0 schema is available at `/api/openapi`. Import it into tools like Postman or use the built-in Swagger UI explorer in the web GUI under **Settings > API > REST**.

## Language-Specific Examples

### JavaScript / TypeScript

```javascript
const response = await fetch('http://localhost:3000/api/stashes', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: 'Bearer cs_your_token',
  },
  body: JSON.stringify({
    name: 'My Stash',
    description: 'Created via JS',
    tags: ['example'],
    files: [{ filename: 'hello.js', content: 'console.log("hello")' }],
  }),
});
const stash = await response.json();
```

### Python

```python
import requests

response = requests.post('http://localhost:3000/api/stashes',
    headers={'Authorization': 'Bearer cs_your_token'},
    json={
        'name': 'My Stash',
        'description': 'Created via Python',
        'tags': ['example'],
        'files': [{'filename': 'hello.py', 'content': 'print("hello")'}]
    })
stash = response.json()
```
