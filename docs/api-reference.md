# REST API Reference

ClawStash exposes a REST API for programmatic access. All endpoints are served from the same origin as the web GUI.

## Authentication

When `ADMIN_PASSWORD` is set, every endpoint needs a Bearer token except those marked `none` and those under [System](#system):

```bash
curl -H "Authorization: Bearer cs_your_token" http://localhost:3000/api/stashes
```

Without a token the answer is `401`; with an unknown or expired one, or one that lacks the scope,
it is `403`. An error is `{ "error": "<message>" }`. See
[authentication.md](authentication.md) for token creation and scopes.

> The MCP endpoint (`POST /mcp`) is authorized the same way: the `mcp` scope only opens the
> transport, and each MCP tool then requires `read` or `write` exactly like its REST
> equivalent — see [mcp.md → Scopes](mcp.md#scopes).

## Endpoints

### Stashes

| Endpoint                               | Method | Scope | Description                                                                                           |
| -------------------------------------- | ------ | ----- | ----------------------------------------------------------------------------------------------------- |
| `/api/stashes`                         | GET    | read  | List stashes (`?search=&tag=&archived=&page=&limit=`, more under [List parameters](#list-parameters)) |
| `/api/stashes`                         | POST   | write | Create a stash (`201`)                                                                                |
| `/api/stashes/:id`                     | GET    | read  | Get a single stash with all files                                                                     |
| `/api/stashes/:id`                     | PATCH  | write | Update a stash; only the fields sent change                                                           |
| `/api/stashes/:id`                     | DELETE | write | Delete a stash with its versions                                                                      |
| `/api/stashes/:id/files/:filename/raw` | GET    | read  | Raw file content                                                                                      |
| `/api/stashes/:id/access-log`          | GET    | read  | Who read and wrote it, newest first (`?limit=`, default 100, max 1000)                                |
| `/api/stashes/:id/related`             | GET    | read  | What belongs to a stash and why                                                                       |
| `/api/stashes/stats`                   | GET    | read  | Storage statistics                                                                                    |
| `/api/stashes/activity`                | GET    | read  | Reads and writes by day, caller and stash (`?days=`)                                                  |
| `/api/stashes/tags`                    | GET    | read  | All tags with counts (`?include_archived=`)                                                           |
| `/api/stashes/metadata-keys`           | GET    | read  | All unique metadata keys                                                                              |
| `/api/stashes/graph`                   | GET    | read  | Tag relationship graph (`?tag=&depth=&min_weight=&min_count=&limit=`)                                 |
| `/api/stashes/graph/stashes`           | GET    | read  | Stash relationship graph, see [Stash graph](#stash-graph)                                             |
| `/api/overview`                        | GET    | read  | Main stashes, their ties and what changed (`?since=`, `?days=`)                                       |
| `/api/overview/levels`                 | GET    | read  | The map at every time the web GUI zooms through, or that of a search (`?search=`, `?tag=`)            |
| `/api/seen`                            | GET    | read  | Date up to which changes have been seen                                                               |
| `/api/seen`                            | PUT    | write | Mark changes as seen                                                                                  |

An unknown stash, file or version is a `404`.

> **Short IDs**: wherever a stash ID is taken, its first characters are enough (at least 8) as long as only one stash starts with them. That covers `:id` in every route here, `ids=`, the `to` of a link, and `stashId` of the backup routes. If several stashes start with it the answer is `400` and asks for more characters; it never picks one.

> **`?archived=` query param**: only the literal strings `true` and `false` are honored. Any other value (e.g. `?archived=1`, `?archived=yes`) is rejected with `400 Bad Request` and `{ "error": "Invalid 'archived' value. Use 'true' or 'false'." }`. Omit the parameter entirely to get active **and** archived stashes.

> **Archived stashes in listings**: unlike `/api/stashes`, `/api/stashes/tags` and `/api/stashes/graph/stashes` leave archived stashes out unless `?include_archived=true` is given. On the stash graph this also applies to `total_stashes`.

> **Raw file route response header**: `/api/stashes/:id/files/:filename/raw` returns `Content-Disposition: inline; filename*=UTF-8''…` for text files so non-ASCII filenames are preserved when downloaded. Base64 files are served as their **decoded bytes** with `Content-Disposition: attachment` and a `Content-Type` from the extension (`png`, `jpg`/`jpeg`, `gif`, `webp`, `pdf`, `zip`, `gz`, `tar`, `json`, `txt`); everything else — SVG included — is `application/octet-stream`, always with `X-Content-Type-Options: nosniff`.

#### Search

`?search=` looks in name, description, tags, filenames and file content. A match in the name ranks highest, then description and tags, then filenames, then content; among equals the newest update comes first. A word of two or more characters also matches longer ones that start with it. When no stash holds all words, the hits hold at least one of them, and `match` says so. The answer has the plain list's fields plus:

| Field                | Meaning                                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `query`              | The search as sent                                                                                                                                                                                      |
| `match`              | `all`: every hit holds every word. `any`: no stash holds all of them, these hold at least one. Absent when the search has no searchable word                                                            |
| `stashes[].places`   | Where the words stand, best first: `{ file, line, heading, text }`, with `line` counted from 1 in the stored file. Absent when only name, description, tags or filenames match                          |
| `stashes[].snippets` | Match highlights by field (`**…**`)                                                                                                                                                                     |
| `rows`               | First page only: up to two rows of Markdown tables that answer the search, `{ id, name, sign, file, line, section, head, cells, updated, ended }`. Absent without any. They follow `tag` and `archived` |

Searches are done one after the other, those of `/api/overview/levels` and of MCP included, and at most 64 may wait. One more gets a `503` with `Retry-After`. A search whose caller closes the connection before its turn is left out.

`limit` is 20 by default for a search. Of the parameters below a search takes `since` only, because hits come by relevance; any other is a `400`.

#### List parameters

Without any of these the answer is the plain list, newest update first. One of them is enough to add the fields of the next table to every item, and `next` to the answer (`null` on the last page). `limit` is 50 by default; at most 1000 in the plain list, at most 200 with one of these.

| Parameter  | Meaning                                                                                                                                                                                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ids=`     | Only these stashes: up to 100 IDs, separated by commas. Unknown ones are left out, an ambiguous one is a `400`, an empty value finds nothing                                                                                                                                 |
| `ended=`   | `true` or `false`. Ended means archived, replaced by another stash, or named so (`[archived]`, `[deprecated]`, …)                                                                                                                                                            |
| `since=`   | A date, or `seen`. Items changed since then carry `change`; it does not filter                                                                                                                                                                                               |
| `changed=` | `true` or `false`: only what changed since `since` (`seen` when omitted), or only the rest                                                                                                                                                                                   |
| `sort=`    | `updated` (default), `changed`, `created`, `name`, `sign`, `size` or `reads`. `changed` is `changed_at`; `updated` also moves with a new name or new tags. `sign` is the short name; names sort without regard to case and with numbers in order (`Note 2` before `note 10`) |
| `dir=`     | `asc` or `desc`; default `asc` for `name` and `sign`, else `desc`                                                                                                                                                                                                            |
| `after=`   | `next` of the page before, which also carries its order. While others write, it misses or repeats only a stash whose own place in the order moves; `page=` also shifts the others. Not together with `page=`                                                                 |

A date is ISO 8601: a day (`2026-03-01`, from midnight UTC) or a moment with its zone. A value that cannot be used is a `400` that names the parameter.

| Field on each item | Meaning                                                                                                                                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sign`             | Short name: what differs from the other names                                                                                                                                                                          |
| `state`            | What is true now, in one sentence                                                                                                                                                                                      |
| `state_by`         | `agent`: written by an agent. `page`: the first sentence of the page                                                                                                                                                   |
| `changed_at`       | When one of its files last changed or went                                                                                                                                                                             |
| `reads`            | How often agents read it, through REST or MCP; reads in the web GUI do not count                                                                                                                                       |
| `ended`            | See above                                                                                                                                                                                                              |
| `belongs`          | The stash it hangs on: `{ id, sign, why }` or `null`                                                                                                                                                                   |
| `change`           | With `since` or `changed`, when it changed: `{ kind, at, from, to, values, more, state, main, file, line, removed, … }`. `values` names up to three values as `{ label, old, now }`, `removed` the files that are gone |

#### Stash graph

`GET /api/stashes/graph/stashes` answers `{ nodes, edges, time_range, total_stashes }` with stashes and their tags as nodes. It shows which stashes share tags or were created at the same time; what their content says about each other is in `/api/overview` and `/api/stashes/:id/related`.

| Parameter               | Meaning                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `mode=`                 | `relations` (default) or `timeline`; `versions` leaves out the edges between stashes created within 24 hours of each other |
| `since=`, `until=`      | Only stashes created in this span, as ISO 8601                                                                             |
| `tag=`                  | Only stashes with this tag                                                                                                 |
| `limit=`                | Stashes, last updated first: default 200, max 1000                                                                         |
| `min_shared_tags=`      | How many tags two stashes need in common for an edge, default 1                                                            |
| `include_versions=true` | Adds the older versions as nodes                                                                                           |
| `include_archived=true` | Adds archived stashes                                                                                                      |

#### State and links

Create and update take two fields that say what the content alone does not:

| Field   | Input                                                                                                                                                                    | In the answer                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `state` | One sentence on what is true now, up to 500 characters. Kept in `metadata.state` and wins over it; `""` removes it, new `metadata` without a `state` key do not          | `state`, absent without one                                                 |
| `links` | Up to 20 `{ "to": "<stash-id>", "as": "part_of" \| "see" \| "replaces" }`. Replaces the whole set, like tags; `[]` removes all. A stash that is replaced counts as ended | `links` with the full `to` and the `name` of the target, absent without any |

- **No new version**: a PATCH with only `state`, `links`, `archived` or `backup_enabled` keeps `version`, `updated_at` and the file dates. The access log shows `state` or `links` instead of `update`, and nothing when both were stored already. The exception is a stash whose `metadata.state` holds something no `state` ever wrote, a field of your own: replacing or removing that is a new version, so it stays in the history.
- Links are not part of a version, so a restore leaves them alone.
- A link to an unknown or ambiguous stash, to the stash itself, or two links to the same stash are a `400` that names the ID. So is `replaces` to a stash that already replaces this one, directly or through others: all of them would count as ended. Nothing is stored then, the other fields included.
- When a create or update wrote a version, the answer also has `related` (up to five stashes that belong to it, with the reason) and `check`: other stashes that name a lower version of something just written, as `{ id, name, says, file, line }`. `check` is a hint to look there. It cannot tell an outdated text from a second installation.

#### What belongs together, what changed

- **`GET /api/stashes/:id/related`** answers `{ ready, related, total, belongs, changed }`. `related` holds up to 18 stashes, running ones first, each with `why`, `weight` (0 to 1) and `by` (`agent` for a link, else `text`). While the index is being built, `ready` is `false` as in the overview: links are there, ties read from the text may be missing, so an empty `related` does not mean that nothing belongs to the stash. It does not count as a read.
- **`GET /api/overview`** answers with up to 20 main stashes (`mains`) and what hangs on them, the ties between them (`lines`), what hangs on none (`loose`), and what changed since a date. While the index is being built, after an upgrade of the server or an import, `ready` is `false` and only totals, changes and tags are filled.
  - `?days=N` (1 to 3650; anything else but `auto` is a `400`) is the map of the last N days: only stashes whose content changed in that time can be main stashes, and `mains`, `lines` and `loose` hold no others. `window` then says `{ days, from, inside }`, with the number of running stashes inside; without `days` it is `null`. Totals, `changed` and `tags` stay those of the whole store, so `changed` may name a stash that is not on this map; its `main` is then `null`.
  - `?days=auto` is what the web GUI opens with. Main stashes are first the 8 that changed last, however long ago, then up to 6 with the strongest ties to those that changed within two years, and the remaining places go by the rule of the map. The map holds what changed in the last 365 days and those tied ones; with fewer than 40 stashes older ones up to two years back fill it up, tied ones first, and with fewer than 20 the newest of any age. `window` is `{ days: 365, from, inside, older }`: `older` counts those of `inside` that changed before `from`, and only this answer has it. Times shorter than 365 days go on from this map, `days=365` does not.
  - The map of a time is a step on the way from the whole map: with a shorter time a main stash stays, in the same `cell`, until its last change lies before it. Only `auto` also takes signs away, to make room for the recent ones. Free places are filled by the same rule as on the whole map. Asking never moves or stores a place.
  - In a large store the main stashes of a time are chosen among those on the map and the 100 inside that promise most by reads and ties.
- **`GET /api/overview/levels`** answers with the map of the whole store and of every time the web GUI zooms through, at once: `levels` from wide to narrow, each with `window`, `mains`, `lines`, `loose` and `homes` (the main stash of each changed one). They hold IDs; `names` and `signs` say once for each stash what the overview repeats. It may be up to a minute old in the order of the main stashes, as reads change that slowly; it never shows what was deleted, archived or changed since. For an agent one `GET /api/overview` is enough.
  - `?search=<words>`, with `&tag=<tag>` if wanted, answers with the map of the hits alone: the same ones `GET /api/stashes` lists for them, archived ones included, and the same `match`. `total` is the number of hits, `ended`, `changed` and `changed_total` count among them, ties and stashes that are no hits are left out, and `loose` begins with the best hits. Main stashes are chosen by how well they match, by reads and by ties to other hits: the best hit counts as much as five full ties. A hit with a place on the map of the store takes that `cell` when it becomes a main stash, unless it is taken at that time. This answer is worked out anew each time. `tag` without `search` is a `400`.
- **`GET /api/seen`** answers `{ until, since }`. `until` is `null` until it is set; "changed" then counts from seven days ago, which `since` shows.
- **`PUT /api/seen`** takes `{ "until": "<date>" }`, or `null` to remove it, and answers with `previous`, which undoes it. Send `as_of` of the overview that was looked at, so that a change made meanwhile stays unseen. A date in the future is a `400`. A stored one (the clock of the server ran ahead) counts as now. There is one value for the whole store.
- **`GET /api/stashes/activity`** covers 30 days by default and 90 at most, today included. It answers `{ since, days, clients, top }`: reads and writes per day (UTC), up to 20 callers and the ten stashes that agents read most (`top`, without the reads of the web GUI). A caller is named by the label of its token, without one by the name its user agent gives, else `MCP`, `REST` or `Web`. The log keeps the last 20,000 or so entries, so on a busy server the first days may be empty.

> **Access log**: each entry of `/api/stashes/:id/access-log` is `{ id, stash_id, source, action, timestamp, ip, user_agent, client }`. `source` is `api`, `mcp` or `ui`. `action` is one of `read`, `read_file:<name>`, `read_versions`, `read_version:<n>`, `read_version_diff:<a>..<b>`, `restore_version:<n>`, `create`, `update`, `state`, `links`, `archive`, `unarchive`, `backup_enable`, `backup_disable`. Lists, searches, the overview and related stashes are not logged. `client` is the label of the API token that called, and `null` for a login session, in open mode and on entries written before this field existed. Whoever may read stashes also sees the labels here and in `/api/stashes/activity`.

> **Statistics**: `/api/stashes/stats` has `totalStashes`, `totalFiles`, `totalBytes`, `topLanguages`, and names what could be tidied: `with_state` (stashes whose state an agent wrote), `named_ended` (`{ id, name }` of stashes named as ended but not archived) and `similar_tags` (groups of `{ tag, count }` whose tags differ only in case, separators or a plural s).

#### File fields

Every file in `files[]` carries these fields (create / update accept the first two; `updated_at` is read-only):

| Field        | Type                   | Default  | Meaning                                                                                                                                                                                                                                                                                                                                       |
| ------------ | ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `encoding`   | `"utf8"` \| `"base64"` | `"utf8"` | How `content` is encoded. `base64` = standard base64 of arbitrary bytes (images, PDFs, archives): alphabet `A-Z a-z 0-9 + /`, `=` padding optional, spaces / tabs / line breaks are ignored and stripped. Anything else is rejected with `400` (`files[0].content: Content is not valid base64 …`). Stored canonical (no whitespace, padded). |
| `attachment` | boolean                | `false`  | Show the file as a plain attachment (name, size, download) instead of rendering / highlighting it. Always `true` for base64 files — the server forces it.                                                                                                                                                                                     |
| `updated_at` | ISO 8601 string        | —        | Server-managed: last change to this file. An update that resends a file with the same filename, content, language, `attachment` and `encoding` keeps its `updated_at`; changed and new files get the update time.                                                                                                                             |

- The content limit (10 MB of characters) applies to the base64 text, so a binary file can hold about 7.5 MB of bytes.
- One request may have 50 MB, all files of the stash together; above that the answer is `413`, and also when more than 10 MB of it are JSON outside of strings. While other large requests are being read, one above 10 MB may get a `503` with `Retry-After`.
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
> `created_at` and `created_by` describe the write that _replaced_ the version; on version 1 and on
> the current one (`created_by` is `current`) they describe the version itself.

> **Diff**: `v1` and `v2` are two different version numbers, else the answer is `400`.

> **Restore semantics**: restore is non-destructive. It writes a new version
> at the head whose content matches the snapshot you passed in `:version`;
> the older versions are kept. Restoring version 2 of a stash currently at v5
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

| Endpoint               | Method | Scope | Description                                                                                            |
| ---------------------- | ------ | ----- | ------------------------------------------------------------------------------------------------------ |
| `/api/tokens`          | GET    | admin | List API tokens (metadata incl. `expiresAt`, never the token value)                                    |
| `/api/tokens`          | POST   | admin | Create API token (`201`); `scopes` defaults to `["read"]`                                              |
| `/api/tokens/:id`      | DELETE | admin | Delete API token                                                                                       |
| `/api/tokens/validate` | POST   | none  | Say whether the Bearer token sent is valid and its scopes; an unknown one is `200` with `valid: false` |

> **Token expiry:** `POST /api/tokens` takes `label`, `scopes` and an optional
> `expiresInDays` (integer, `1`–`3650`, counted from creation). Without it — or with `null` —
> the token never expires. The response and every entry of `GET /api/tokens` carry
> `expiresAt` (ISO 8601 timestamp or `null`). An expired token is answered exactly like an
> unknown one (`403` on REST, `401` on `/mcp`, `valid: false` from `/api/tokens/validate`) and
> stays listed until it is deleted. Details: [authentication.md → Token Expiry](authentication.md#token-expiry).

### Admin

| Endpoint             | Method | Scope   | Description                                                                                                                    |
| -------------------- | ------ | ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `/api/admin/auth`    | POST   | none    | Login with `{ "password": "…" }`; answers `{ token, expiresAt }`. At most 16 KB, which have to arrive within 5 seconds (`408`) |
| `/api/admin/logout`  | POST   | session | Invalidate the session sent as Bearer token                                                                                    |
| `/api/admin/session` | GET    | none    | Whether the token sent is valid, its scopes, and whether one is required                                                       |
| `/api/admin/export`  | GET    | admin   | Export all data as ZIP                                                                                                         |
| `/api/admin/import`  | POST   | admin   | Import data from ZIP (multipart field `file`)                                                                                  |

> **`/api/admin/auth` rate limit.** 10 attempts per 15 minutes per client,
> and 50 per 15 minutes across all clients (`LOGIN_GLOBAL_MAX`, `0` = off);
> beyond either the answer is `429` with a `Retry-After` header, the correct
> password included. A successful login clears both counters (one with the cookie
> below only its own) and sets the cookie `clawstash_login_device`: a client that
> sends it back is counted on its own (10 attempts per 15 minutes) and still gets
> in when the limit across all clients is reached. It is optional and no session. With `TRUST_PROXY` on, the
> per-client limit also holds for `/api/admin/logout` and for token checks through
> `/api/tokens/validate` and `/api/admin/session`. Which address
> counts as "the client" depends on `TRUST_PROXY` — see
> [deployment.md](deployment.md#environment-variables).

> **`/api/admin/import` semantics.** Wipes all stash data (`stashes`,
> `stash_files`, `stash_versions`, `stash_version_files`, `stash_relations`,
> `stash_links`, `map_places`, `access_log`, `stashes_fts` and the knowledge index, which
> is built again in the background). **Preserves** `admin_sessions` and
> `api_tokens` so the importing admin stays logged in and existing API
> integrations keep working against the freshly imported data. Foreign
> exports (a ZIP from a different server) therefore do NOT carry their
> tokens across — re-issue tokens / re-login on the target server if needed.
> The answer counts what was stored in `imported`: `stashes`, `files`, `versions`,
> `versionFiles`, `links`, `places` (on the map), and in `skipped` the `links` and `places`
> that could not be kept — see [backup.md](backup.md#zip-export-and-import). Errors: `400` for a
> file that is no export, `411` without `Content-Length`, `413` above 100 MB, `503` with `Retry-After` while other large requests are being read.

### GitHub Backup

Mirror stashes into a GitHub repository — full guide: [backup.md](backup.md).

| Endpoint                      | Method | Scope | Description                                                            |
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
| `/api/backup/log`             | GET    | read  | Recent sync log (`?stashId=&limit=`, default 50, max 200)              |

> Per-stash opt-out: `PATCH /api/stashes/:id` with `{"backup_enabled": false}` excludes a stash
> from the mirror (its mirrored copy is removed on the next sync, subject to the delete mode).

> `stashId` may be a short ID. An ambiguous one is a `400` in all three routes that take it.
> `sync` without a connected repository and `github/*` without a connected account are a `400` too.

### System

None of these needs a token.

| Endpoint              | Method | Description                                                                                                        |
| --------------------- | ------ | ------------------------------------------------------------------------------------------------------------------ |
| `/api/health`         | GET    | Health check: status, timestamp; with `read` also the number of stashes and files                                  |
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
# Archive a stash (it then counts as ended)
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

## OpenAPI

The full OpenAPI 3.0 schema is available at `/api/openapi`. Import it into tools like Postman. The web GUI lists every call under **Settings → REST**; a click on one copies its cURL command.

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
