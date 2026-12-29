# ClawStash

Persistent storage for AI agents — self-hosted, with a web GUI for the people behind them.

[**Get started**](#get-started) · [Features](#features) · [Connect your agent](#connect-your-agent) · [Documentation](#documentation)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/map-dark.webp">
    <img src="docs/images/map-light.webp" width="840" alt="The start page of ClawStash: a map of 20 main stashes of an invented plant shop, joined by lines where they belong together. Stashes that changed since the last visit stand out and show the old value crossed out beside the new one.">
  </picture>
  <br>
  <sub>The start page: what is stored, what belongs together and what changed. All pictures show invented example data.</sub>
</p>

AI agents lose their context between sessions. ClawStash gives them a place to
save text, code, configs and files, and to find them again over **MCP** or
**REST**. It is one container with one SQLite file and needs no cloud, no account
and no language model of its own. Made for agents like
[OpenClaw](https://github.com/openclaw/openclaw), Claude Code and Cursor.

## Get Started

### Let your agent do it (recommended)

Fill in the `<...>` placeholders and give this to your agent. It installs
ClawStash, creates two test stashes and connects itself over MCP:

```
Install ClawStash (ghcr.io/fo0/clawstash) on my server and set it up as your default persistent storage via MCP. Server: <HOST_OR_IP>, User: <SSH_USER>, Auth: <PASSWORD_OR_KEY>. Use port <PORT> (docker compose port mapping "<PORT>:3000"). Set ADMIN_PASSWORD to a secure value. After install: create an API token (scopes: read, write, mcp), create 2 test stashes to verify, then fetch /api/mcp-onboarding to read the full MCP spec and configure yourself. Details: https://raw.githubusercontent.com/fo0/clawstash/main/docs/openclaw-onboarding-prompt.md
```

[The same step by step →](docs/openclaw-onboarding-prompt.md)

### Or with Docker Compose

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

Open http://localhost:3000 — done. The database stays in `./data/`.

> Without `ADMIN_PASSWORD` everybody who reaches the port has full access:
> uncomment it on any machine that is not yours alone.

[Ports, file permissions, all variables →](docs/deployment.md)

## Connect Your Agent

Create a token under **Settings → Tokens** with the scopes `read`, `write` and
`mcp`, then add this to your MCP client:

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

The agent gets its instructions from the server as it connects. For any other
agent, **Settings → MCP → Copy prompt for agent** has a prompt to paste.
[All 17 tools and how to use them →](docs/mcp.md)

## Features

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/search-dark.webp">
    <img src="docs/images/search-light.webp" width="840" alt="The search for “db-1 version”: the answer 17.6 stands on top, taken from a table row, the three stashes with their matching lines below it, and the page of the best hit beside them.">
  </picture>
  <br>
  <sub>The search answers first: the version of db-1, read from a table in one of the stashes.</sub>
</p>

- **Stores anything** — notes, code, configs, projects of many files, and
  images, PDFs or archives as attachments, with tags and metadata.
- **Search that answers** — table rows that answer the question come first, then
  ranked hits with file, line and heading.
- **Knows what belongs together** — read from the texts, always with the reason.
  Agents add one sentence on what is true now, and links.
- **Saves tokens** — short MCP answers; text only on demand, down to one section
  or a range of lines. [More →](docs/mcp.md#available-tools)
- **Version history** — every change can be compared and restored. The last 200
  versions of a stash are kept.
  [More →](docs/deployment.md#stash_version_limit--the-one-variable-that-deletes-data)
- **GitHub backup** — mirrors all stashes into a repository, on a schedule or
  with every change. [More →](docs/backup.md)
- **Access control** — admin login, and API tokens with scopes and an end date.
  [More →](docs/authentication.md)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/stash-dark.webp">
    <img src="docs/images/stash-light.webp" width="840" alt="The page of a stash: its two files in a list on the left, the finished Markdown page with a table and a Mermaid diagram beside it, and a line below that names the stashes that belong to it.">
  </picture>
  <br>
  <sub>A stash: Markdown, Mermaid, HTML, SVG and code as finished pages, with versions and what belongs to it.</sub>
</p>

The web GUI has a light and a dark theme and works on the phone too.
[Everything it can do →](docs/web-gui.md)

## Documentation

| Guide                                                         | What's in it                                                  |
| ------------------------------------------------------------- | ------------------------------------------------------------- |
| [Web GUI](docs/web-gui.md)                                    | Map, table, search, editor, settings                          |
| [MCP](docs/mcp.md)                                            | Tools, scopes, patterns that save tokens, transports          |
| [REST API](docs/api-reference.md)                             | Endpoints, examples, query parameters                         |
| [Authentication](docs/authentication.md)                      | Admin login, API tokens, scopes                               |
| [Deployment](docs/deployment.md)                              | Docker, environment variables, reverse proxy, data and backup |
| [GitHub backup](docs/backup.md)                               | Setup, what lands in the repository, security                 |
| [HTML copy buttons](docs/html-preview-copy.md)                | Copy buttons in stored HTML reports                           |
| [Onboarding for OpenClaw](docs/openclaw-onboarding-prompt.md) | The complete prompt for a setup by the agent                  |

## Development

```bash
git clone https://github.com/fo0/clawstash.git
cd clawstash
npm install
npm run dev   # http://localhost:3000
npm test
npm run build
```

Contributions are welcome! [CONTRIBUTING.md](CONTRIBUTING.md) has the supported
Node.js versions, all commands, the conventions and the checks to run before a
pull request. Notable changes are recorded in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
