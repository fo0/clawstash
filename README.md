# ClawStash

**Persistent storage for AI agents.** Store text, code, configs, and files — retrieve them via MCP or REST API.

Built for agents like [OpenClaw](https://github.com/openclaw/openclaw) that need a reliable place to save and recall information across sessions.

## Why ClawStash?

AI agents lose context between sessions. ClawStash gives them a persistent memory:

- **Store anything** — code snippets, configs, notes, multi-file projects, and binary attachments (images, PDFs, archives as base64)
- **Organize with tags & metadata** — structured key-value metadata and tags for easy retrieval
- **Full-text search** — ranked hits with file, line and heading, and table rows that answer the search
- **Knows what belongs together** — read from the texts, with the reason and what changed; agents add a `state` in one sentence and links
- **Token-efficient** — short MCP answers; content only on demand, down to a section or a range of lines
- **Version history** — every change is tracked, diffable, and restorable; the last 200 snapshots per stash are kept (`STASH_VERSION_LIMIT`, `0` = keep everything — [what gets deleted, and when](docs/deployment.md#stash_version_limit--the-one-variable-that-deletes-data))
- **GitHub backup** — mirror all stashes into a GitHub repo (scheduled, on change, or manual) with "Sign in with GitHub" or a PAT — see [docs/backup.md](docs/backup.md)

## Web GUI

For people who want a quick look. Light and dark, on a phone too, and it loads nothing from other hosts itself.

- **Map** — up to 20 main stashes with what belongs to them, how they stand and what changed; zoom through time with the wheel, two fingers or `+` / `-`, from everything to the last day
- **Table** — all stashes, to filter, sort and change several at once
- **Search** — the answer first, then the hits with the place in the text beside them (`/` or `Ctrl+K`), or all of them on the map
- **Stash** — its files in a list beside the text, one file at a time or all in two columns, source, changes, versions with restore, details
- **Edit** — the finished page beside the text; drafts survive a crash, and what others saved meanwhile can be merged
- **Settings** — tokens, GitHub backup, activity of agents, export and import, MCP and REST access, theme, updates

It draws Markdown, HTML, SVG, Mermaid (also ` ```mermaid ` blocks) and code. HTML files run no scripts, but can offer [copy buttons](docs/html-preview-copy.md). `?` lists the keys.

## Get Started

### 1. Let your agent do it (recommended)

Copy this into your OpenClaw agent — it installs ClawStash, creates test stashes, and sets up MCP automatically:

```
Install ClawStash (ghcr.io/fo0/clawstash) on my server and set it up as your default persistent storage via MCP. Server: <HOST_OR_IP>, User: <SSH_USER>, Auth: <PASSWORD_OR_KEY>. Use port <PORT> (docker compose port mapping "<PORT>:3000"). Set ADMIN_PASSWORD to a secure value. After install: create an API token (scopes: read, write, mcp), create 2 test stashes to verify, then fetch /api/mcp-onboarding to read the full MCP spec and configure yourself. Details: https://raw.githubusercontent.com/fo0/clawstash/main/docs/openclaw-onboarding-prompt.md
```

Replace the `<...>` placeholders with your server details — your agent handles the rest.

> Step-by-step version: [docs/openclaw-onboarding-prompt.md](docs/openclaw-onboarding-prompt.md)

### 2. Manual setup

Run this on your server — no clone needed:

```bash
mkdir clawstash && cd clawstash && cat > docker-compose.yml <<'EOF'
services:
  clawstash:
    image: ghcr.io/fo0/clawstash:latest
    ports:
      - "3000:3000"
    volumes:
      - ./data:/app/data
    environment:
      - NODE_ENV=production
      - DATABASE_PATH=/app/data/clawstash.db
      # - ADMIN_PASSWORD=your-secret-password
    restart: unless-stopped
EOF
docker compose up -d
```

Open http://localhost:3000 — done. Database persists in `./data/`.

> Change port mapping (e.g. `"8080:3000"`) for a different port. Uncomment `ADMIN_PASSWORD` to protect the instance.
> If login fails and the logs show `SQLITE_READONLY` (data directory created by an older version), run `sudo chown -R 1000:1000 ./data` once and restart — details in [Deployment → Bind mounts & file permissions](docs/deployment.md#bind-mounts--file-permissions).

After starting, hand your AI agent the onboarding prompt from **Settings → MCP** (**Copy prompt for agent**; the box with a new token has the same button and puts the token in). Or point the agent at the server's own guides:

```
GET http://<HOST_OR_IP>:<PORT>/api/agent-skill      # SKILL.md — when to store, workflow, conventions, limits, errors, maintenance
GET http://<HOST_OR_IP>:<PORT>/api/mcp-onboarding   # the skill plus the complete MCP specification (every tool's JSON Schema)
GET http://<HOST_OR_IP>:<PORT>/llms.txt             # discovery index when the agent only knows the host
```

Connected via MCP, the agent gets the same guidance without fetching anything: the server hands out usage `instructions` on `initialize`, exposes the two guides as resources (`clawstash://guide/skill`, `clawstash://guide/onboarding`), and `get_server_info` returns the token's scopes, the callable tools, the size limits and every endpoint in one call.

## MCP Connection

Add to your MCP client config (OpenClaw, Claude Code, Cursor, etc.):

```json
{
  "mcpServers": {
    "clawstash": {
      "type": "streamable-http",
      "url": "http://<HOST_OR_IP>:<PORT>/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

Create API tokens in the web GUI under **Settings → Tokens** (scopes: `read`, `write`, `mcp`).

> **Breaking change — MCP tokens need `read` / `write`.** The `mcp` scope is a transport
> gate: it lets a token connect to `/mcp`, and nothing more. Each MCP tool is authorized
> separately, with the same scope its REST equivalent requires — `read` to read stashes,
> `write` for `create_stash`, `update_stash`, `archive_stash` and `delete_stash`. Until
> now the MCP endpoint checked only `mcp`, so a token carrying just that scope could write
> through MCP while every REST write route rejected it.
>
> **Who is affected:** anyone whose agent uses a token with `mcp` but without `write` (or
> without `read`). Its calls now come back as MCP tool errors naming the missing scope.
> **Fix:** issue a new token with `read`, `write` and `mcp` and swap it into the agent's
> MCP config. Expect to need this: the scope combination was recommended here and in
> [docs/openclaw-onboarding-prompt.md](docs/openclaw-onboarding-prompt.md), but the
> self-onboarding endpoint `GET /api/mcp-onboarding` and [docs/mcp.md](docs/mcp.md) named
> only `mcp` until this release — a token created by following those two must be reissued.
> Unaffected: tokens that already carry `read`/`write`/`mcp` (or `admin`), and the local
> **stdio** transport, which carries no token at all.

## MCP Tools

| Tool                | What it does                                      |
| ------------------- | ------------------------------------------------- |
| `get_overview`      | Main stashes, how they stand, what changed        |
| `create_stash`      | Store new content with files, tags, metadata      |
| `read_stash`        | One stash without its text: state, links, files   |
| `read_stash_file`   | Read a file, or only a section or lines of it     |
| `list_stashes`      | Browse all stashes, or what changed since a date  |
| `search_stashes`    | Full-text search with ranked results              |
| `update_stash`      | Update existing stash content                     |
| `delete_stash`      | Remove a stash                                    |
| `archive_stash`     | Archive/unarchive a stash without deleting        |
| `list_tags`         | List all tags with usage counts                   |
| `get_tag_graph`     | Explore tag relationships                         |
| `get_stats`         | Storage statistics                                |
| `get_rest_api_spec` | Fetch the OpenAPI 3.0 schema (JSON)               |
| `get_mcp_spec`      | Fetch the full MCP specification (markdown)       |
| `refresh_tools`     | Get latest tool specs (for connected agents)      |
| `check_version`     | Check for updates (with upgrade instructions)     |
| `get_server_info`   | Orient: scopes, callable tools, limits, endpoints |

## Documentation

| Doc                                                       | Content                                                |
| --------------------------------------------------------- | ------------------------------------------------------ |
| [OpenClaw Onboarding](docs/openclaw-onboarding-prompt.md) | Copy-paste prompt for full agent-driven setup          |
| [API Reference](docs/api-reference.md)                    | REST endpoints, examples, query parameters             |
| [MCP Guide](docs/mcp.md)                                  | MCP tools, token-efficient patterns, transport options |
| [Authentication](docs/authentication.md)                  | Admin login, API tokens, scopes                        |
| [GitHub Backup](docs/backup.md)                           | Mirror stashes into a GitHub repo: setup, security     |
| [HTML copy buttons](docs/html-preview-copy.md)            | Copy buttons in stored HTML reports                    |
| [Deployment](docs/deployment.md)                          | Docker, CI/CD, GHCR, production setup                  |

## Development

**Prerequisites:** Node.js 22.23.4+, 24.22.1+ or 26.12.1+. `package.json` declares `engines: { "node": "^22.23.4 || ^24.22.1 || >=26.12.1" }` — the first patch of each supported line with the fix for CVE-2026-111497 ("Node2Shell", Brotli decoder out-of-bounds write); Node 20 and the odd majors 23/25 are EOL without a fix. Any other version draws an `EBADENGINE` warning from `npm install`. Docker and CI run Node 26.

```bash
git clone https://github.com/fo0/clawstash.git
cd clawstash
npm install
cp .env.example .env   # adjust DATABASE_PATH / ADMIN_PASSWORD as needed

npm run dev            # Next.js dev server at http://localhost:3000
npm run format         # auto-format with Prettier (CI verifies formatting via format:check)
npm run lint           # ESLint (correctness rules; formatting stays with Prettier)
npx tsc --noEmit       # TypeScript type check (no npm script — CI runs this exact command)
npm test               # vitest test suite (npm run test:watch for watch mode)
npm run build          # production build
npm start              # serve the production build
npm run mcp            # MCP server (stdio transport, for local MCP client testing)
```

CI runs that same chain (`format:check` → `tsc --noEmit` → `lint` → `test` → `build`, in that order)
from one reusable workflow, `quality.yml`: `ci.yml` calls it on every pull request and push to `main`,
and `docker-publish.yml` (manual `workflow_dispatch`) calls it before it builds the image. Alongside
it, `docs-format.yml` (Prettier on `**.md`) and GitHub's CodeQL analysis run on PRs. Run the local
chain before every push, so a red step locally is caught before it is a red check.

See [CONTRIBUTING.md](CONTRIBUTING.md) for code-style rules and the PR workflow.

## License

[MIT](LICENSE)
