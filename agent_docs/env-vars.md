# Environment Variables

Full environment-variable reference. CLAUDE.md carries only the 3 variables an agent must know; everything else lives here. Placeholders + comments: `.env.example`.

## The three an agent must know

Moved from `CLAUDE.md -> Environment Variables` (context budget, v1.56.0).

`DATABASE_PATH` (SQLite file, default `./data/clawstash.db`) · `ADMIN_PASSWORD` (unset = open access) · `CLAWSTASH_ENCRYPTION_KEY` (secrets at rest, 64 hex, auto-generated). Full list: below and `.env.example`.

**Secrets Locations:**

Never committed -- `.env` (template `.env.example`), CI secret store, container host env, fixtures synthetic; per-class table: _Secrets Locations_ below. New secret: placeholder in `.env.example`, ask the user; never `gh secret set` unprompted.

## All variables

| Variable                   | Description                                                                                                                                                                             | Default               | Required                                |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------- |
| `PORT`                     | Server port                                                                                                                                                                             | `3000`                | No                                      |
| `HOSTNAME`                 | Bind address of the production server (`server.js` reads `process.env.HOSTNAME \|\| '0.0.0.0'`). Docker sets it to the container id, so the `Dockerfile` overrides it back to `0.0.0.0` | `0.0.0.0`             | No                                      |
| `DATABASE_PATH`            | Path to SQLite database file                                                                                                                                                            | `./data/clawstash.db` | No                                      |
| `NODE_ENV`                 | Environment mode                                                                                                                                                                        | `development`         | No                                      |
| `ADMIN_PASSWORD`           | Admin password for login (unset = open access)                                                                                                                                          | --                    | No                                      |
| `ADMIN_SESSION_HOURS`      | Admin session duration in hours (0 = unlimited). Any value that is not a finite number >= 0 falls back to `24`                                                                          | `24`                  | No                                      |
| `TRUST_PROXY`              | Trust `X-Forwarded-*` and `X-Real-IP` headers (exactly `1` or `true` when behind nginx, Traefik, Cloudflare, etc.) -- see the rate-limit note below                                     | off                   | No (recommended behind a reverse proxy) |
| `CLAWSTASH_ENCRYPTION_KEY` | Key for secrets at rest (GitHub backup token), 64 hex chars. Unset = auto-generated key file next to the DB (`data/.clawstash-key`)                                                     | auto-generated        | No                                      |
| `STASH_VERSION_LIMIT`      | Snapshots kept per stash in `stash_versions`. `0` = unlimited (pruning off). **Deletes data** — see the note below                                                                      | `200`                 | No                                      |

> `CLAWSTASH_ENCRYPTION_KEY` is the only variable whose loss is unrecoverable: without it the encrypted GitHub-backup token cannot be read back. Back it up together with the database.

> `STASH_VERSION_LIMIT` is the only variable that deletes user data, so its blast radius is deliberately small (`src/server/stores/version-store.ts` -> `pruneVersions`). Pruning runs **only** while a new snapshot is being inserted for that one stash — `updateStash`, and `restoreStashVersion` through it — inside the caller's transaction, and never touches another stash. There is no start-up sweep, and no migration deletes rows (migrations stay append-only), so upgrading by itself removes nothing: a stash loses its oldest snapshots on its next update, and only once it holds more than the limit. `stash_version_files` rows follow via `ON DELETE CASCADE`. Every prune logs `[DB] Pruned N version snapshot(s) of stash <id> (STASH_VERSION_LIMIT=N)`. Set it to `0` to keep the pre-#535 unbounded behaviour. Admin import (`/api/admin/import`) writes version rows directly and is not pruned — a restored backup arrives intact.

> `TRUST_PROXY` decides whose word the rate limiter takes for a client's address (`src/server/auth-rate-limit.ts`). On: `X-Forwarded-For` (first entry), then `X-Real-IP`. Off: neither -- both are client-written headers without a proxy in front, and `X-Real-IP` is no longer read unconditionally. Off therefore means: the per-client `login` bucket keys on the last `X-Forwarded-For` entry (the socket address as Next.js fills it in, or what an undeclared proxy appended -- one shared address if the proxy forwards none or a NAT hides the clients, and client-chosen for a client that sends its own header), `token-validate` / `logout` are not limited (a shared bucket there would lock every user's UI), and the access log records no IP. So a proxy deployment that relied on `X-Real-IP` without `TRUST_PROXY` must set it. Because the per-client key can be forged, admin login also has a ceiling of 50 attempts / 15 min across all clients (`LOGIN_GLOBAL_MAX`, no env var): once reached, every login answers 429 until the window ends, the correct password included; sessions and API tokens are unaffected, a successful login resets the count, and the server logs `[security] Login ceiling reached` once per window.

> Both boolean-ish and numeric variables fail silently rather than loudly: `TRUST_PROXY` is an exact string compare against `'1'` / `'true'` (`src/server/auth-rate-limit.ts` -> `isTrustedProxy`, inlined again in `src/middleware.ts` -> `isHttpsRequest` because the Edge runtime cannot import that Node-only module -- change both together), so `yes` / `on` / `TRUE` leave forwarded headers untrusted; `ADMIN_SESSION_HOURS` (`src/server/auth.ts`) rejects NaN, negative and infinite values back to `24`. Verify the effective behaviour after setting them -- a typo looks like the default, not like an error. `ADMIN_PASSWORD` behaves the same way in the other direction: an empty value (`ADMIN_PASSWORD=`) is indistinguishable from unset (`process.env.ADMIN_PASSWORD || ''` in `src/server/auth.ts`) and leaves the instance in open mode, which `src/instrumentation.ts` announces with a `[security] ... OPEN MODE` warning at startup. `CLAWSTASH_ENCRYPTION_KEY` is the one validated variable that fails **loudly**: anything that is not exactly 64 hex characters throws on first use (`src/server/backup/backup-crypto.ts`) rather than falling back to the auto-generated key file, and a corrupt key file throws too instead of being regenerated.

> Two silent edge cases the note above flattens. `ADMIN_SESSION_HOURS` goes through `Number.parseFloat` (`src/server/auth.ts` -> `ADMIN_SESSION_HOURS`), which reads only the leading number: `8h` becomes `8`, and `00:30`, `0x10`, `0h` or `-0` become `0` -- a session that never expires, not the `24` fallback. Only a value without a leading number, a negative number or an infinite one falls back to `24`. An **empty** `CLAWSTASH_ENCRYPTION_KEY` (`CLAWSTASH_ENCRYPTION_KEY=`) is not validated at all: `getEncryptionKey()` (`src/server/backup/backup-crypto.ts`) treats it as unset and reads or generates the key file `dirname(DATABASE_PATH)/.clawstash-key` without an error or a log line -- only a non-empty value that is not 64 hex characters throws. The key-file suite in `src/server/backup/__tests__/backup-crypto.test.ts` stubs the variable to `''` and pins that path.

## Client-bundle variables (inlined at build time)

| Variable                                 | Description                                                                                                                                 | Default | Required |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------- |
| `NEXT_PUBLIC_CLAWSTASH_FETCH_TIMEOUT_MS` | Deadline in ms for the web UI's own API requests (`src/api.ts`). `0` = no timeout. Export/import and GitHub-backed calls get 6x this budget | `10000` | No       |

> `NEXT_PUBLIC_*` values are inlined into the client bundle by Next.js, so this one is fixed at **build** time — changing it means rebuilding, not restarting. A request that exceeds the deadline rejects with a typed `ApiTimeoutError` (`src/api.ts`), never an unhandled abort. Same fail-safe parsing as the runtime variables: negative, fractional or non-numeric values fall back to `10000`.

## Build-time variables (CI / Docker only)

Read at **build** time, never at runtime: `scripts/generate-build-info.js` (the `prebuild` npm script) bakes them into `build-info.json`, which `src/server/version.ts` serves via `/api/version`. Unset locally, both fall back to the working tree's git information — the image has no `.git` directory, so CI passes them explicitly (`Dockerfile` `ARG`/`ENV`, set from `github.sha` / `github.ref_name` in `docker-publish.yml`).

| Variable           | Description                                                             | Default                           | Required |
| ------------------ | ----------------------------------------------------------------------- | --------------------------------- | -------- |
| `BUILD_COMMIT_SHA` | Commit the build came from; truncated to a 7-char short hash on display | `git rev-parse --short HEAD`      | No       |
| `BUILD_BRANCH`     | Branch name reported by the running container                           | `git rev-parse --abbrev-ref HEAD` | No       |

## Secrets Locations

| Secret class           | Where it lives                                                                                                                                                                                                                                                                                                                                                            | Never commit |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Local dev secrets      | `.env` (gitignored), template in `.env.example`                                                                                                                                                                                                                                                                                                                           | Yes          |
| At-rest encryption key | `CLAWSTASH_ENCRYPTION_KEY`, or the auto-generated key file `dirname(DATABASE_PATH)/.clawstash-key` (default `data/.clawstash-key`, mode 0600). The path follows `DATABASE_PATH`; `.gitignore` and `.dockerignore` exclude `.clawstash-key`, the database and its WAL/SHM sidecars at any depth, so a relocated database stays out of commits and the Docker build context | Yes          |
| CI/CD secrets          | GitHub Actions secrets (`gh secret set`)                                                                                                                                                                                                                                                                                                                                  | Yes          |
| Production secrets     | Deployment platform's secret store (Docker host env / orchestrator secret manager)                                                                                                                                                                                                                                                                                        | Yes          |
| Test fixtures          | Synthetic values only -- never real credentials                                                                                                                                                                                                                                                                                                                           | Yes          |

Rules:

- The at-rest key is the only secret that lives **inside the data volume** rather than in the environment, and the only one whose loss is unrecoverable — a volume backup carries it, a database-file-only backup does not. Restoring a database without the matching key means the stored GitHub-backup token cannot be decrypted and the connection has to be re-established (no stash data is lost). `src/server/backup/backup-crypto.ts`, `docs/backup.md`, `docs/deployment.md`.
- New secret needed -> add to `.env.example` with placeholder + comment, document here, request from user.
- Never `gh secret set` from agent code without explicit user command.
- The `basic-sec-review` skill scans for committed secrets.

<!-- Generated by claude-code-optimizer v1.56.0 -->
