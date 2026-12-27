# Deployment

## Docker Compose (recommended)

```bash
cp .env.example .env
# Edit .env to set ADMIN_PASSWORD
docker compose up -d
```

Open http://localhost:3000.

The `docker-compose.yml` uses a named volume (`clawstash-data`) for database persistence.

> **`.env` is not handed to the container automatically.** Compose reads it for `${...}` interpolation inside `docker-compose.yml` — that is how `${PORT:-3000}` picks the published host port — but only the keys listed under the service's `environment:` block actually reach the app. The committed file forwards `NODE_ENV`, `PORT` and `DATABASE_PATH` only, so `ADMIN_PASSWORD` (and `ADMIN_SESSION_HOURS`, `TRUST_PROXY`, `CLAWSTASH_ENCRYPTION_KEY`) stay unset — the instance comes up in open mode. Add them to the service, or point it at the file:
>
> ```yaml
> services:
>   clawstash:
>     env_file: .env # everything in .env, or:
>     environment:
>       - ADMIN_PASSWORD=your-secret-password
> ```

### Using the GHCR Image

To use the pre-built image instead of building locally, edit `docker-compose.yml`:

```yaml
services:
  clawstash:
    # comment out: build: .
    image: ghcr.io/fo0/clawstash:latest
    ports:
      - '${PORT:-3000}:3000'
    volumes:
      - clawstash-data:/app/data
    environment:
      - NODE_ENV=production
      - PORT=3000
      - DATABASE_PATH=/app/data/clawstash.db
    restart: unless-stopped
```

```bash
docker compose up -d
```

## Docker (manual)

### Local Build

```bash
docker build -t clawstash .
docker run -p 3000:3000 -v clawstash-data:/app/data clawstash
```

### GHCR Image

```bash
docker pull ghcr.io/fo0/clawstash:latest
docker run -p 3000:3000 \
  -e ADMIN_PASSWORD=your-secret \
  -v clawstash-data:/app/data \
  ghcr.io/fo0/clawstash:latest
```

## Bind mounts & file permissions

The server process inside the container runs as the unprivileged `node` user (**uid 1000**), not as root. The container _starts_ as root only so the entrypoint can fix ownership of the data directory, then immediately drops privileges before launching the app.

- **Named volume** (`clawstash-data:/app/data`, the default in `docker-compose.yml`): works out of the box — Docker seeds the volume with the image's ownership.
- **Bind mount** (`./data:/app/data`): on Linux hosts Docker creates `./data` owned by `root:root`. The entrypoint chowns the data directory to `node` on every start, so this also works out of the box.

You only need to intervene in these cases:

| Case                                                                      | Fix                                                                            |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Running an **older image** (which started directly as `node`)             | One-time on the host: `sudo chown -R 1000:1000 ./data`, then restart           |
| Compose file sets a custom **`user:`** (entrypoint then can't chown)      | Make the mounted directory writable for that uid: `sudo chown -R <uid> ./data` |
| Mount where chown is impossible (NFS `root_squash`, read-only mount, ...) | Ensure uid 1000 can write the directory by other means, or use a named volume  |

### Symptom: login fails / `SQLITE_READONLY`

If the data directory or database file is not writable by uid 1000, the logs show one of:

```
SqliteError: attempt to write a readonly database  (code: 'SQLITE_READONLY')
SqliteError: unable to open database file           (code: 'SQLITE_CANTOPEN')
ClawStash cannot start: the database directory '/app/data' is not writable ...
```

Typical effect: the server starts and pages load, but **admin login fails** (creating a session is the first database write). Fix the ownership as above and restart the container:

```bash
docker compose down
sudo chown -R 1000:1000 ./data
docker compose up -d
```

## Node.js (without Docker)

**Prerequisites:** Node.js 22.23.4+, 24.22.1+ or 26.12.1+ — `package.json` declares `engines: { "node": "^22.23.4 || ^24.22.1 || >=26.12.1" }`, the first patched release of each supported line for CVE-2026-111497 ("Node2Shell", Brotli decoder out-of-bounds write). Node 20 and the odd majors 23/25 are EOL without a fix. Docker and CI run Node 26.

### Development

```bash
npm install
npm run dev
```

### Production

```bash
npm run build
npm start
```

Both serve on port 3000 (configurable via `PORT` env variable).

## Environment Variables

| Variable                   | Description                                                                                                                                                                                                                                         | Default               |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `PORT`                     | Server port                                                                                                                                                                                                                                         | `3000`                |
| `HOSTNAME`                 | Bind address (the standalone `server.js` reads `HOSTNAME` and falls back to `0.0.0.0`). Docker sets it to the container id, so the image overrides it back to `0.0.0.0`; set it to e.g. `127.0.0.1` to expose the app only to a local reverse proxy | `0.0.0.0`             |
| `DATABASE_PATH`            | SQLite database path                                                                                                                                                                                                                                | `./data/clawstash.db` |
| `NODE_ENV`                 | Environment mode — set to `production` when serving a built image (the Dockerfile and both compose snippets above already do)                                                                                                                       | `development`         |
| `ADMIN_PASSWORD`           | Admin password (unset = open access)                                                                                                                                                                                                                | —                     |
| `ADMIN_SESSION_HOURS`      | Session duration in hours (0 = unlimited)                                                                                                                                                                                                           | `24`                  |
| `TRUST_PROXY`              | Number of reverse proxies in front of the app (nginx, Traefik, Cloudflare, …); their `X-Forwarded-*` headers are then trusted — see below                                                                                                           | off                   |
| `LOGIN_GLOBAL_MAX`         | Admin login attempts per 15 minutes across all clients; `0` = no ceiling — see below                                                                                                                                                                | `50`                  |
| `CLAWSTASH_ENCRYPTION_KEY` | Key for secrets at rest (64 hex chars); unset = auto-generated key file `data/.clawstash-key`                                                                                                                                                       | auto-generated        |
| `STASH_VERSION_LIMIT`      | Version snapshots kept per stash; `0` = unlimited. **Deletes data** — see below                                                                                                                                                                     | `200`                 |

Several of these variables fail silently, so a typo looks like the default rather than an error. The accepted formats:

- `TRUST_PROXY` is the number of reverse proxies in front of the app, `1` to `99`; `true` means `1`. Anything else (`0`, `yes`, `on`, `TRUE`) leaves it off and `X-Forwarded-*` headers untrusted. A proxy that sets a forwarded header adds its entry at the end, so the app takes the n-th entry from the right — the first one when the list is shorter, because a proxy that replaces the header leaves one entry — and ignores what stands before it. This needs a proxy that sets the header (nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`, likewise `X-Forwarded-Proto` and `X-Forwarded-Host`); a header it does not set reaches the app as the client sent it. The count holds for the client address (`X-Forwarded-For`), the base URL in the generated specs (`X-Forwarded-Proto`, `X-Forwarded-Host`) and HSTS (`X-Forwarded-Proto`).

  | In front of the app    | `TRUST_PROXY` |
  | ---------------------- | ------------- |
  | nothing                | unset         |
  | one proxy, e.g. nginx  | `1`           |
  | Cloudflare, then nginx | `2`           |

  Set too low, the outer proxy counts as the client and all of its visitors share one limit for login and one for token checks. Ten failed logins, whoever made them, then stop login for all of them (a browser that has logged in before keeps its own limit, below), and ten failed token checks keep the web GUI from opening, in browsers with an open session too — each for up to 15 minutes. The access log names the proxy, and the base URL and HSTS follow the inner connection, so the base URL may read `http`. Set too high, entries count that no proxy wrote. The number only holds if the app cannot be reached past the proxies, so do not publish its port to the outside as well.

  **Upgrading from 2.0.0 or earlier:** `1` and `true` used to mean only "on"; they now mean one proxy. Behind one proxy nothing has to change. **Behind two or more, set `TRUST_PROXY` to their number**, or what "set too low" describes above applies from the first start. The server log says once per start when a request carries more `X-Forwarded-For` entries than proxies are declared.

- `TRUST_PROXY` also decides which client address the login and token rate limits use. On, it is the `X-Forwarded-For` entry above. Off, no header is believed — without a proxy in front `X-Forwarded-For` and `X-Real-IP` are written by the client — so **behind a reverse proxy set `TRUST_PROXY`**, including on an existing deployment that worked without it because the proxy sets `X-Real-IP`. That header alone is not enough: where `X-Forwarded-For` is missing, Next.js fills in the address of the connection, which is the proxy's, and all visitors share one limit. So the proxy has to send `X-Forwarded-For`. Without the switch the login limit falls back to the address of the last hop (one shared bucket of 10 attempts per 15 minutes if the proxy forwards no `X-Forwarded-For`, or if a NAT in front of the container hides the clients), token and session validation are not rate-limited, and the access log records no client IP.
- Admin login is additionally capped at 50 attempts per 15 minutes across all clients, with or without `TRUST_PROXY`, because a client address is not always trustworthy and never scarce. Once that ceiling is reached login is answered with `429` until the 15 minutes are over, the correct password included. Admin sessions that are already open and API tokens keep working, and so does login in a browser that has logged in before: every successful login leaves a cookie (`clawstash_login_device`, sent to the login route only, 90 days, void once `ADMIN_PASSWORD` changes) that gives the browser its own limit of 10 attempts per 15 minutes. The cookie is no session and does not replace the password. A successful login below the ceiling resets the count, one with that cookie leaves it alone. The server log shows `[security] Login ceiling reached` when it trips, together with the value in effect.
- `LOGIN_GLOBAL_MAX` is that ceiling: a non-negative integer, default `50`, `0` = no ceiling. Anything else (`off`, `false`, a negative or fractional number) falls back to `50`, so a typo leaves login protected. It is yours to set because the ceiling cuts both ways: it bounds password guessing whatever address a client claims, and while it is reached nobody can log in from a new browser. If someone keeps it reached on purpose, restrict who can reach `/api/admin/auth` at the proxy or firewall — raising the number does not help. Raise it if several people share the admin password and it trips by accident, and keep it above 10, the per-client limit, or a single client can use it up. Set it to `0` only where something else limits that path (a rate limit or IP allowlist at the proxy), or where `TRUST_PROXY` counts the proxies correctly, every one of them writes `X-Forwarded-For` itself, the app is reachable through them only, and 10 attempts per address are few enough for your password. With `0` and neither of those, nothing bounds password guessing.
- `ADMIN_PASSWORD=` (empty) is the same as unset — the instance stays in open mode, which the startup log announces with a `[security] ... OPEN MODE` warning.
- `ADMIN_SESSION_HOURS` takes plain decimal hours. Only its leading number is read, so `8h` counts as `8`, but `00:30` or `0x10` count as `0` — a session that never expires. A value without a leading number, or a negative one, falls back to `24`.
- `CLAWSTASH_ENCRYPTION_KEY` is the loud one: a non-empty value that is not exactly 64 hex characters throws the first time a secret is read or written. An empty value counts as unset. The auto-generated key file sits next to the database, at `dirname(DATABASE_PATH)/.clawstash-key` — `data/.clawstash-key` is only the default location, so back it up from the directory that holds the database.

Copy `.env.example` and adjust as needed:

```bash
cp .env.example .env
```

### `STASH_VERSION_LIMIT` — the one variable that deletes data

Version history used to grow without bound: every update of a stash adds a
snapshot to `stash_versions` (plus a row per file in `stash_version_files`),
and nothing ever removed one. `STASH_VERSION_LIMIT` caps that at 200 snapshots
per stash by default.

Because a cap deletes data, the pruning is deliberately narrow:

- It runs **only while a new snapshot is written for that one stash** — an
  update, or a restore (which goes through update) — inside the same
  transaction. It is incremental and attached to a user action.
- It **never sweeps the whole table**, at start-up or otherwise, and no
  migration deletes rows. Upgrading to this version removes nothing on its
  own: a stash loses its oldest snapshots on its next update, and only once it
  holds more than the limit.
- Every prune is logged:
  `[DB] Pruned 3 version snapshot(s) of stash <id> (STASH_VERSION_LIMIT=200)`.
- Admin import (`/api/admin/import`) writes version rows directly and is not
  pruned, so a restored backup arrives intact.

**To keep the previous unbounded behaviour, set `STASH_VERSION_LIMIT=0`.** Any
value that is not a non-negative integer falls back to `200` rather than to an
accidentally tiny cap.

### Client-bundle variables (inlined at build time)

`NEXT_PUBLIC_*` variables are baked into the JavaScript the browser downloads,
so they are fixed when the image is built — changing one needs a rebuild, not a
restart.

- `NEXT_PUBLIC_CLAWSTASH_FETCH_TIMEOUT_MS` (default `10000`) — deadline in
  milliseconds for the web UI's own API requests. `fetch` has no built-in
  timeout, so without it a proxy that accepts a connection and then goes silent
  leaves the UI spinning forever; with it the request rejects as a typed
  `ApiTimeoutError`. Full data export/import and every call that reaches the
  GitHub API get 6x this budget. `0` disables the deadline (the previous
  behaviour). Non-integer or negative values fall back to `10000`.

### Build-time variables (Docker build only)

Two more variables are read at **build** time and never at runtime. The `prebuild` script (`scripts/generate-build-info.js`) bakes them into `build-info.json`, which `/api/version` then serves as the running build's identity.

- `BUILD_COMMIT_SHA` — commit the build came from; truncated to a 7-char short hash on display. Falls back to `git rev-parse --short HEAD` of the working tree.
- `BUILD_BRANCH` — branch name reported by the running container. Falls back to `git rev-parse --abbrev-ref HEAD` of the working tree.

Both are declared as `ARG` in the `Dockerfile`, and `docker-publish.yml` passes them from `github.sha` / `github.ref_name`. An image has no `.git` directory (`.dockerignore` excludes it), so the git fallback yields empty strings — a locally built image reports a blank branch/commit on `/api/version` unless you pass them explicitly:

```bash
docker build \
  --build-arg BUILD_COMMIT_SHA="$(git rev-parse HEAD)" \
  --build-arg BUILD_BRANCH="$(git rev-parse --abbrev-ref HEAD)" \
  -t clawstash .
```

## Data & Backup

- Database: single SQLite file at `DATABASE_PATH` (default `./data/clawstash.db`)
- The `data/` directory is gitignored
- For backup: copy the database file, or use **Export** in the web GUI (**Settings → Storage**) to download a ZIP of all data
- **Also copy `data/.clawstash-key`** (or set `CLAWSTASH_ENCRYPTION_KEY`): secrets at rest — e.g. the stored GitHub backup token — are encrypted with this key. A restored database without the matching key cannot decrypt them; the GitHub connection then has to be re-established (no stash data is lost).
- For restore: use **Import** in the same place or replace the database file
- **Upgrade**: the server brings the database up to date when it starts, in one transaction. Ties between stashes and the map are then computed in the background; until that is done `GET /api/overview` answers `ready: false`, everything else works. No step is needed, but copy the database file first
- Continuous off-site mirroring: see the [GitHub backup](backup.md) feature

## CI/CD (GitHub Actions)

The repository includes `.github/workflows/docker-publish.yml` which, when triggered:

1. **Check code** — the reusable `quality.yml` chain that `ci.yml` also runs on every pull request and push to `main`: Prettier `format:check`, TypeScript type-check, ESLint, the vitest suite, Next.js build (all mandatory; the job fails on the first red step)
2. **Build & push** — Multi-stage Docker image pushed to GitHub Container Registry (GHCR)

Triggered manually via `workflow_dispatch` (GitHub → **Actions** tab); there is no automatic push trigger. Two dispatches never push in parallel: the second waits for the first (concurrency group `docker-publish`).

## Architecture Notes

- Next.js standalone output mode for minimal Docker images
- Multi-stage Docker build with Node 26-slim, pinned by index digest (Dependabot bumps it)
- `better-sqlite3` requires native compilation (python3/make/g++ in build stage)
- Single process serves frontend + API + MCP endpoint
- SQLite WAL mode for concurrent read performance
