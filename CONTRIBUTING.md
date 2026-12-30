# Contributing to ClawStash

Thanks for your interest in contributing to ClawStash! Here's how to get started.

## Development Setup

**Prerequisites:** Node.js 22.23.4+, 24.22.1+ or 26.12.1+. `package.json` declares `engines: { "node": "^22.23.4 || ^24.22.1 || >=26.12.1" }` — the first patch of each supported line with the fix for CVE-2026-111497 ("Node2Shell", Brotli decoder out-of-bounds write); Node 20 and the odd majors 23/25 are EOL without a fix. Outside that range `npm install` prints an `EBADENGINE` warning. Docker/CI pin Node 26.

```bash
git clone https://github.com/fo0/clawstash.git
cd clawstash
npm install
cp .env.example .env   # optional — every variable has a working default
npm run dev
```

This starts the Next.js development server on port 3000 with both the frontend and API routes. Without a `.env` the app falls back to port 3000, `./data/clawstash.db` and open admin access; see [`.env.example`](.env.example) for what you can change.

### Commands

```bash
npm run dev            # Next.js dev server at http://localhost:3000
npm run format         # auto-format with Prettier (CI verifies formatting via format:check)
npm run lint           # ESLint (correctness rules; formatting stays with Prettier)
npx tsc --noEmit       # TypeScript type check (no npm script — CI runs this exact command)
npm test               # vitest test suite (npm run test:watch for watch mode)
npm run build          # production build
npm start              # serve the production build
npm run mcp            # MCP server (stdio transport, for local MCP client testing)
```

## Making Changes

1. Fork the repository and create a feature branch from `main`
2. Make your changes
3. Run the automated checks before pushing — `ci.yml` runs the same chain on every PR (via the
   reusable `quality.yml`, which also gates `docker-publish.yml`), so a red step locally is the
   same red step on your PR:
   - `npm run format:check` — Prettier formatting
   - `npx tsc --noEmit` — TypeScript type check
   - `npm run lint` — ESLint (correctness rules only)
   - `npm test` — vitest test suite
   - `npm run build` — production build

   Alongside it, `docs-format.yml` (Prettier on `**.md`) and GitHub's CodeQL analysis run on PRs.

4. Commit with a clear, descriptive message (Conventional Commits)
5. Open a pull request against `main`

## Project Structure

- `src/app/` — Next.js App Router (pages, layouts, API route handlers)
- `src/server/` — Server-side logic (database, auth, MCP, OpenAPI)
- `src/ui/` — Web GUI, one folder per screen
- `src/components/` — React components the GUI builds on (Markdown, Mermaid, HTML preview, tag and metadata fields)
- `src/utils/` — Shared utility functions
- `src/hooks/` — Shared React hooks

See `CLAUDE.md` for detailed architecture documentation.

## Code Style

- TypeScript with strict mode
- Formatting enforced by Prettier (`npm run format` to auto-fix, `npm run format:check` to verify)
- Correctness linted by ESLint 10 flat config (`eslint.config.js`) — no formatting rules there, so it never fights Prettier
- 2-space indentation, single quotes
- Functional React components with TypeScript interfaces for props
- Plain CSS with custom properties (no CSS-in-JS): classes with the prefix of their screen, colours only from the tokens in `src/ui/app/theme.css`
- Named imports, `@/*` path aliases for server-side imports

## Reporting Issues

Please use [GitHub Issues](https://github.com/fo0/clawstash/issues) to report bugs or request features. Include:

- Steps to reproduce (for bugs)
- Expected vs. actual behavior
- Environment details (Node.js version, OS, browser)

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
