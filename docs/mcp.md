# MCP Integration

ClawStash implements the [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) for direct AI agent integration. Any MCP-compatible client can connect — including OpenClaw, Claude Code, Cursor, and others.

## Setup

### Streamable HTTP (remote / network)

Add to your MCP client config:

```json
{
  "mcpServers": {
    "clawstash": {
      "type": "streamable-http",
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer cs_your_mcp_token"
      }
    }
  }
}
```

This works over the network — your ClawStash instance can run anywhere.

### stdio (local)

For local-only setups without network:

```json
{
  "mcpServers": {
    "clawstash": {
      "command": "npx",
      "args": ["tsx", "src/server/mcp.ts"],
      "cwd": "/path/to/clawstash"
    }
  }
}
```

The stdio process does **not** read `.env`: Next.js loads that file for `npm run dev` /
`npm start`, `tsx` does not. Without its own environment it opens `./data/clawstash.db` relative
to `cwd`, prunes with the default `STASH_VERSION_LIMIT` (200) and writes `http://localhost:3000`
into its instructions, guide resources and spec tools. When the web server runs with other
values, hand the same ones to the stdio process through the client's `env` block, e.g.
`"env": { "DATABASE_PATH": "/path/to/clawstash.db", "STASH_VERSION_LIMIT": "200", "PORT": "3000" }`
next to `cwd` — every value a string.

> **Note:** Create an API token with the scopes `read`, `write` and `mcp` in the web GUI under **Settings → Tokens**. When `ADMIN_PASSWORD` is not set, no token is needed.

## Scopes

`mcp` is a **transport gate**: it decides whether a token may connect to `/mcp` at all — it
is not a capability. Each tool is authorized separately, with the same scope its REST
equivalent requires: `read` for the tools that read stash data, `write` for the tools that
create, change or delete it. The usual ladder applies (`admin` implies everything, `write`
implies `read`).

A call the token's scopes do not cover comes back as a normal MCP tool error
(`isError: true`) naming the missing scope — no exception, no partial write. A token holding
only `mcp` can connect and read the server's own specification, nothing more.

The **stdio** transport carries no token: the MCP client spawns the server locally with the
operator's own privileges, so it runs with full access, as before.

Details: [docs/authentication.md → Token Scopes](authentication.md#token-scopes).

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
> MCP config. Expect to need this: the scope combination was recommended in the README and in
> [docs/openclaw-onboarding-prompt.md](openclaw-onboarding-prompt.md), but the
> self-onboarding endpoint `GET /api/mcp-onboarding` and this page named
> only `mcp` until this release — a token created by following those two must be reissued.
> Unaffected: tokens that already carry `read`/`write`/`mcp` (or `admin`), and the local
> **stdio** transport, which carries no token at all.

## Available Tools

The cost of an answer is in tokens (o200k), measured on a store of 89 stashes; it is paid on
every call. The tool list itself costs about 2,900 tokens per session, the instructions 370.

| Tool                | Scope   | What it does                                                                                                         | An answer costs                                    |
| ------------------- | ------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `get_overview`      | `read`  | The store at a glance: main stashes and how each one stands, what changed. **Best first call.**                      | 1,600                                              |
| `search_stashes`    | `read`  | Ranked full-text search: table rows that answer, then stashes with the matching lines.                               | 60 – 1,100                                         |
| `list_stashes`      | `read`  | All stashes, last updated first; with `since` only what changed, with old and new values.                            | 80 per stash (50 of them: 4,100)                   |
| `read_stash`        | `read`  | One stash without its text: state, links, what belongs to it, files with sizes.                                      | 160 – 440                                          |
| `read_stash_file`   | `read`  | One file, or only a `section` or `lines` of it.                                                                      | the text; a section often 100 – 200                |
| `create_stash`      | `write` | Store a stash. Answers with related stashes and pages that may be outdated.                                          | 40 – 250                                           |
| `update_stash`      | `write` | Change a stash. Answers the same way.                                                                                | 40 – 300                                           |
| `archive_stash`     | `write` | Archive a stash or bring it back. In the GUI only under **Archived**; MCP and REST list it unless `archived: false`. | 40                                                 |
| `delete_stash`      | `write` | Delete a stash and its history.                                                                                      | 30                                                 |
| `list_tags`         | `read`  | All tags with their counts.                                                                                          | 2,100                                              |
| `get_tag_graph`     | `read`  | Which tags occur together. Rarely useful: links and `related` say more.                                              | 24,200 without `tag`, 2,100 – 9,100 around one tag |
| `get_stats`         | `read`  | Counts and languages.                                                                                                | 90                                                 |
| `get_server_info`   | —       | Your scopes, callable tools, size limits, endpoints. After a refused call, not routinely.                            | 460                                                |
| `check_version`     | `read`  | Running version and whether an update is available; `upgrade` carries the steps.                                     | 320; more with an update to report                 |
| `refresh_tools`     | —       | Current tool specification, after an upgrade or a failed call.                                                       | 7,100                                              |
| `get_mcp_spec`      | —       | Full MCP specification (Markdown with tool schemas).                                                                 | 6,900                                              |
| `get_rest_api_spec` | —       | OpenAPI specification of the REST API (JSON).                                                                        | 16,200                                             |

Tools marked — need no scope beyond `mcp`: they describe the server itself and touch no
stash data, matching their unauthenticated REST twins (`/api/openapi`, `/api/mcp-spec`,
`/api/mcp-onboarding`, `/api/agent-skill`). `get_server_info` reports the running build
version only to tokens that hold `read` — the same rule `/api/version` applies.

## How to work with it

1. **Start** — `get_overview`: the main stashes, how each one stands, what changed since the owner
   last looked (the last 7 days when that was never marked; or since a date you give).
2. **Find** — `search_stashes`. The rows and lines on top often are the answer already.
3. **Read a part** — `read_stash_file` with the `section` or the `lines` that search named, not the
   whole file. `read_stash` first when you need the file list, the links or the metadata.
4. **Write** — `update_stash` on the stash that has the topic, `create_stash` for a new one. After
   changing facts, write `state` anew and set `links`.
5. **Look at `check`** in the answer — a hint, see below.

### What an answer leaves out

Answers are compact JSON. An empty field is absent, and so is one at its default (`archived` false,
`backup_enabled` true, `attachment` false, `encoding` `"utf8"`). Lists carry 8-character IDs, which
every tool takes; `read_stash` and the write tools return the full ID. An ID that fits several
stashes is refused with the ID named. No list or write echoes file content.

A search gives the first 5 hits whole and names the others. When no stash holds all words, `note`
says that the hits hold at least one. Searches are done one after the other; when too many wait
already, the answer is a tool error that asks to try again in a few seconds.

### State

`state` is one sentence (at most 500 characters) of what is true now, in the language of the stash:
"Runs 2.11.9 on node-1 since 23 Dec". It is not a summary; that is the `description`. The overview,
lists and searches show it, so one sentence there saves the next agent from reading the page. It is
stored as `metadata.state`; an empty string removes it, new `metadata` without a `state` do not. In the overview, a main stash without one
shows `about`, the first sentence of its page.

### Links

`links` is a list of `{ "to": "<id>", "as": "…" }`, at most 20. Like `tags` it **replaces the whole
set**; `read_stash` shows the present one, `[]` removes all.

| `as`       | Meaning                                                      |
| ---------- | ------------------------------------------------------------ |
| `part_of`  | This stash hangs on the other one, its main stash            |
| `see`      | Related                                                      |
| `replaces` | The other one is outdated; it counts as `ended` from then on |

A target that does not exist, fits several stashes or is the stash itself is refused with a tool
error that names the ID, and nothing of the call is stored. So is `replaces` to a stash that already
replaces this one, directly or through others: all of them would count as ended.

`belongs` (the main stash) and `related` in an answer come with the reason in `why`. Links count
first; the rest the server derives from names, hosts and other shared terms. Setting only `state` or
`links` makes no new version and does not move the date. After an upgrade of the server or an import,
`read_stash` says in `note` while the index is being built: until then both may be incomplete.

### `check` is a hint, not a finding

After a write, `check` names stashes that **may still say an older version** than the one you just
wrote, with the line. It is right about 7 times in 10: a report of last month is meant to name the
version of last month. Look at the line before you change anything.

### What changed

`get_overview` and `list_stashes` take `since`, an ISO 8601 date. Each change comes with its values
(`"Caddy 2.11.7 → 2.11.9"`) or `new: true`. `list_stashes` also takes `"seen"`: since the owner last
looked at the web GUI. `line` is the place of the first change, `file` stands instead for an
attachment, `removed` names files that are gone. A stash counts as changed when the text of a file did; a new name, tag or
state alone does not count.

## Binary files and attachments

Each file in `create_stash` / `update_stash` takes two optional fields besides `filename`, `content` and `language`:

- `encoding`: `"utf8"` (default, text) or `"base64"` — the standard base64 of arbitrary bytes (images, PDFs, archives). Padding is optional, spaces and line breaks are ignored; anything else outside the base64 alphabet is rejected as a tool error (`Content is not valid base64 …`). The 10 MB content limit applies to the base64 text (≈ 7.5 MB of bytes). Over HTTP one call may have 50 MB, all files together; above that the answer is a `413`.
- `attachment`: `true` shows the file as a plain attachment (name, size, download) instead of rendering it. Always `true` for base64 files.

`read_stash` and `read_stash_file` return both fields where they are not at their default, and
`updated_at`, the server-managed time of that file's last change. Resending a file unchanged in
`update_stash` keeps its `updated_at`.

- `size` / `total_size` count decoded bytes for base64 files, characters for text.
- `read_stash(include_content=true)` lists base64 files **without** `content` (no bulk base64 in the context); `read_stash_file` returns the base64 text — decode it before use. It refuses `section` and `lines` for them.
- Search never matches base64 content; filenames stay searchable.
- To download the bytes directly, use REST `GET /api/stashes/{id}/files/{filename}/raw`.

## Self-Onboarding

Every piece of guidance an agent needs is served by the instance itself, from one source of
truth (`src/server/agent-guide.ts`), so the three ways in never disagree:

| Surface                                 | What it is                                                                                                                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP `instructions`                      | Returned on `initialize`. Compact usage guide (start with `get_overview`, workflow, conventions, error handling). Clients such as Claude Code and Cursor put it into the model's context automatically. |
| `get_server_info` tool                  | The token's scopes, which tools it can call and which need a higher scope, size limits, every endpoint of the instance, the build version (with `read`), suggested next steps.                          |
| `clawstash://guide/skill` resource      | SKILL.md in [Agent Skills](https://agentskills.io) format — same text as `GET /api/agent-skill`. Save it under `skills/clawstash/SKILL.md` if your agent loads skills from files.                       |
| `clawstash://guide/onboarding` resource | The skill plus the complete MCP specification (every tool's JSON Schema, data types) — same text as `GET /api/mcp-onboarding`.                                                                          |
| `GET /api/agent-skill`                  | SKILL.md over REST, unauthenticated. When to store, workflow with the REST twin of every tool, naming/tagging conventions, limits, errors, maintenance.                                                 |
| `GET /api/mcp-onboarding`               | Operational guide first, full specification second. Unauthenticated.                                                                                                                                    |
| `GET /llms.txt`                         | Discovery index ([llms.txt](https://llmstxt.org)): purpose, endpoints, links to the guides. Fetch it when you only know the host.                                                                       |

The web GUI (**Settings → MCP**, **Copy prompt for agent**) offers a ready-to-paste onboarding
prompt that names the instance, the token placeholder and these URLs; the box shown once after
creating a token offers the same prompt with the token filled in.

### Keeping up to date

- `check_version` (REST: `GET /api/version`) compares the running build with `main`. When
  `update_available` is true, `upgrade` carries copy-pasteable steps (`docker compose pull &&
docker compose up -d`, or the plain-Node equivalent), a GitHub compare URL listing the commits
  in between, and the changelog link — an agent reports these to the user and never upgrades an
  instance on its own.
- `refresh_tools` returns the full current specification. Call it after a tool call failed with
  an unknown tool or argument, or right after an upgrade — not routinely, it is the whole spec.

## Tool Examples

### Create a stash

```json
{
  "tool": "create_stash",
  "arguments": {
    "name": "Reverse proxy",
    "description": "Hosts, limits and certificates of the reverse proxy. Read before changing a route.",
    "state": "Caddy 2.11.9 on node-1 since 23 Dec, upload limit 64 MB.",
    "tags": ["proxy", "infrastructure"],
    "links": [{ "to": "0a1b2c3d", "as": "part_of" }],
    "files": [
      {
        "filename": "proxy.md",
        "content": "# Reverse proxy\n\n| Service | Host | Version |\n| --- | --- | --- |\n| Caddy | node-1 | 2.11.9 |\n"
      }
    ]
  }
}
```

The answer, with a page that may be behind:

```json
{
  "id": "7f3e9a10-5b7c-4f0e-9a55-2f1f0c6f7d21",
  "version": 1,
  "name": "Reverse proxy",
  "files": ["proxy.md"],
  "related": [{ "id": "0a1b2c3d", "name": "Infrastructure", "why": "part of" }],
  "check": [
    { "id": "0a1b2c3d", "name": "Infrastructure", "says": "Caddy 2.11.7", "line": "hosts.md:14" }
  ],
  "check_hint": "A hint, sometimes wrong: these may still say an older version. Look before you change anything."
}
```

### Search, then read a part

```json
{ "tool": "search_stashes", "arguments": { "query": "caddy version" } }
```

```json
{
  "tool": "read_stash_file",
  "arguments": { "id": "7f3e9a10", "filename": "proxy.md", "section": "Reverse proxy" }
}
```

### Only a new state

```json
{
  "tool": "update_stash",
  "arguments": { "id": "7f3e9a10", "state": "Caddy 2.12.0 on node-1 since 4 Jan." }
}
```

### What changed since a date

```json
{ "tool": "list_stashes", "arguments": { "since": "2026-12-13" } }
```
