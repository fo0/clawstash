# Project Structure

Offloaded from `CLAUDE.md`, which keeps only the top-level skeleton (budgets: `agent_docs/context_budget.md`). Update this file when files are added, moved, or removed.

````
clawstash/
├── package.json                # Dependencies and scripts
├── package-lock.json           # npm lockfile -- always committed; CI/Docker install with `npm ci`
├── tsconfig.json               # TypeScript config (strict, ES2022, Next.js plugin, @/* path alias)
├── next.config.ts              # Next.js config (standalone output, better-sqlite3 external, headers of requests with a body; development-notes.md)
├── vitest.config.ts            # Vitest config (node env, @/* alias, src/**/*.{test,spec}.{ts,tsx})
├── vitest.setup.ts             # Vitest setup file: in-memory Storage where Node's own shadows jsdom's, waits for effects (development-notes.md)
├── eslint.config.js            # ESLint 10 flat config -- correctness rules only, never formatting (development-notes.md -> Linter scope)
├── Dockerfile                  # Multi-stage Docker build (Node 26-slim, Next.js standalone)
├── .dockerignore               # Docker build-context excludes (node_modules, data, .git, *.md, .claude, agent_docs, ...)
├── docker-compose.yml          # Docker Compose deployment
├── docker-entrypoint.sh        # Container entrypoint: chown data dir as root, drop to `node` via setpriv
├── .env.example                # Environment variables template
├── .prettierrc.json            # Prettier options (2-space indent, single quotes, trailing commas, printWidth 100, LF)
├── .prettierignore             # Prettier excludes (`.claude/` is excluded on purpose -- CLAUDE.md -> Coding Conventions)
├── .git-blame-ignore-revs      # Bulk-reformat commits that `git blame` should skip (Prettier baseline, PR #158)
├── test-data.http              # Manual REST scratch file: 20 sample stashes against localhost:3000
├── README.md                   # User-facing entry point: features, quick start, MCP connection, doc index
├── CLAUDE.md                   # Agent entry point: stack, commands, conventions, budgets (details offloaded to agent_docs/)
├── AGENTS.md                   # Pointer to CLAUDE.md for agent tools that read the cross-vendor filename
├── CONTRIBUTING.md             # Contributor setup, the local check chain, code style, PR workflow
├── SECURITY.md                 # Security policy: supported versions, private advisory reporting, scope
├── LICENSE                     # MIT
├── BACKLOG.md                  # Deferred review findings tracker
├── CHANGELOG.md                # Keep-a-Changelog release notes
├── MEMORY.md                   # Session-spanning project knowledge (long-term)
├── SCRATCHPAD.md               # Temporary working context (short-term)
├── agent_docs/                 # Agent process documentation
│   ├── review_process.md       # Review process (`basic-review` skill: on demand + once per milestone)
│   ├── backlog_process.md      # Backlog tracking rules and format
│   ├── memory_process.md       # Memory tracking rules and format
│   ├── refactoring_guidelines.md  # Refactoring principles and rules
│   ├── coding-conventions.md   # Conventions beyond CLAUDE.md's short list (not restated)
│   ├── development-notes.md    # Runtime quirks, Docker/CI notes, refactoring candidates
│   ├── key-patterns.md         # Full pattern reference, short index first (CLAUDE.md only points here)
│   ├── env-vars.md             # Full environment-variable reference + secrets locations
│   ├── deployment.md           # Agent scope of a deploy (operator guide: docs/deployment.md)
│   ├── context_budget.md       # Char budgets for CLAUDE/MEMORY/SCRATCHPAD + offload ladder
│   ├── adr_template.md         # ADR format and triggers
│   ├── ci_formatting_guard.md  # Optional husky + lint-staged pre-commit formatting guard
│   ├── hooks_catalog.md        # Claude Code hook catalog (Tier-1 hooks in .claude/settings.json)
│   ├── mcp_catalog.md          # Project-intended MCP servers, trigger allowlist, reach of unattended runs
│   ├── diagram_prompt.md       # Architecture diagram generation instructions
│   ├── autonomy.md             # Full wording behind the compact CLAUDE.md sections (languages, modes, autonomy, handoff)
│   ├── testing.md              # Test setup, patterns and the constraints pointer
│   ├── memory_archive/         # MEMORY.md entries archived by relevance or budget (context_budget.md)
│   ├── project-overview.md     # Product overview offloaded from CLAUDE.md -> Project Overview
│   └── project-structure.md    # This file
├── docs/                       # User-facing documentation (split from README)
│   ├── api-reference.md        # REST API endpoints, examples, query parameters
│   ├── web-gui.md              # Web GUI by screen, with screenshots
│   ├── mcp.md                  # MCP tools, token-efficient patterns, transport options
│   ├── deployment.md           # Docker, production, CI/CD, GHCR setup
│   ├── authentication.md       # Admin login, API tokens, scopes, security
│   ├── backup.md               # GitHub backup feature: setup, sync semantics, security
│   ├── html-preview-copy.md    # Copy buttons in stored HTML reports, their browser acceptance
│   ├── openclaw-onboarding-prompt.md  # Copy-paste onboarding prompt for OpenClaw agents
│   ├── images/                 # Screenshots with invented example data, light and dark (README, web-gui.md)
│   ├── ARCHITECTURE.mmd        # Mermaid source of the architecture diagram
│   ├── ARCHITECTURE.svg        # Rendered from it (command: CLAUDE.md -> Commands)
│   └── adr/                    # Architecture Decision Records
│       ├── README.md           # Index: title, status, decision of each
│       ├── 0001-record-architecture-decisions.md
│       ├── 0002-github-backup-architecture.md
│       └── 0003-knowledge-index-and-map.md
├── .claude/
│   ├── settings.json           # Tier-1 hooks (session start, context budget, quality-config guard) + trigger allowlist
│   ├── loop.md                 # Default prompt for a bare `/loop`
│   ├── agents/                 # Orca seats: opus-{high,xhigh,max,medium}
│   └── skills/                 # Agent workflow skills: done, pr, basic-review, basic-sec-review, rollback, ci, stuck, beacon, scheduler, orca, lhf, issue-roundtrip, security-roundtrip, ui-mockup, bug-roundtrip, ui-polish, backend-polish, verify
├── .github/
│   ├── dependabot.yml          # Weekly npm + github-actions update PRs
│   ├── ISSUE_TEMPLATE/         # Bug report + feature request templates
│   ├── pull_request_template.md
│   └── workflows/
│       ├── quality.yml         # Reusable (workflow_call) chain: format:check, tsc, lint, tests, build
│       ├── ci.yml              # CI on PRs + pushes to main: calls quality.yml
│       ├── docker-publish.yml  # Manual dispatch: calls quality.yml, then pushes the image to GHCR
│       ├── docs-format.yml     # Prettier-Markdown check on `**.md` (PRs + pushes to main)
│       └── branch-cleanup.yml  # Manual dispatch: deletes merged branches (repo-housekeeping)
├── scripts/
│   ├── generate-build-info.js  # Prebuild script: generates build metadata (git branch, commit, date)
│   └── verify-html-preview-copy.mjs  # Opt-in browser acceptance of the HTML preview's copy buttons (docs/html-preview-copy.md)
├── public/                     # Next.js static assets
├── src/
│   ├── middleware.ts            # Next.js middleware (CORS, security headers) for requests without a body
│   ├── instrumentation.ts       # Next.js boot hook: starts the GitHub backup scheduler and the knowledge builder (nodejs runtime only)
│   ├── app/                    # Next.js App Router
│   │   ├── layout.tsx          # Root layout: metadata, icon, fonts, boot script (theme before the first paint)
│   │   ├── page.tsx            # Renders <Gui />
│   │   ├── Gui.tsx             # Loads the web GUI (src/ui/) in the browser only
│   │   ├── [...slug]/
│   │   │   └── page.tsx        # The same for every other address of the GUI
│   │   ├── mcp/
│   │   │   └── route.ts        # MCP Streamable HTTP endpoint (POST/GET/DELETE)
│   │   ├── llms.txt/
│   │   │   └── route.ts        # GET /llms.txt discovery index (unauthenticated, no stash data)
│   │   └── api/                # API Route Handlers
│   │       ├── _helpers.ts     # Shared utilities (checkScope, checkAdmin, short IDs, dates, getBaseUrl)
│   │       ├── __tests__/      # Helper and route tests (vitest)
│   │       ├── health/route.ts # GET health check (no auth, DB status + stats)
│   │       ├── overview/route.ts # GET main stashes, ties, changes (+ levels/route.ts: at every time of the zoom)
│   │       ├── seen/route.ts   # GET / PUT the date up to which changes are seen
│   │       ├── stashes/
│   │       │   ├── _list-params.ts     # Parses the newer list parameters
│   │       │   ├── route.ts            # GET (list), POST (create)
│   │       │   ├── activity/route.ts   # GET reads and writes by day, caller, stash
│   │       │   ├── stats/route.ts      # GET storage statistics
│   │       │   ├── tags/route.ts       # GET all tags with counts
│   │       │   ├── metadata-keys/route.ts  # GET unique metadata keys
│   │       │   ├── graph/route.ts      # GET tag relationship graph
│   │       │   ├── graph/stashes/route.ts  # GET stash relationship graph
│   │       │   └── [id]/
│   │       │       ├── route.ts        # GET, PATCH, DELETE single stash
│   │       │       ├── access-log/route.ts  # GET access log
│   │       │       ├── related/route.ts     # GET what belongs to it and why
│   │       │       ├── files/[filename]/raw/route.ts  # GET raw file content
│   │       │       └── versions/
│   │       │           ├── route.ts    # GET version list
│   │       │           ├── diff/route.ts  # GET version diff
│   │       │           └── [version]/
│   │       │               ├── route.ts       # GET specific version
│   │       │               └── restore/route.ts  # POST restore version
│   │       ├── tokens/
│   │       │   ├── route.ts            # GET (list), POST (create)
│   │       │   ├── [id]/route.ts       # DELETE
│   │       │   └── validate/route.ts   # POST validate token (per-IP rate-limited)
│   │       ├── admin/
│   │       │   ├── auth/route.ts       # POST login (per-IP rate-limited)
│   │       │   ├── logout/route.ts     # POST logout
│   │       │   ├── session/route.ts    # GET session status (per-IP rate-limited when token supplied)
│   │       │   ├── export/route.ts     # GET ZIP download
│   │       │   └── import/route.ts     # POST ZIP upload
│   │       ├── backup/                 # GitHub Backup API
│   │       │   ├── _helpers.ts         # Shared backup route helpers (requireBackupAdmin)
│   │       │   ├── settings/route.ts   # GET/PUT backup configuration
│   │       │   ├── token/route.ts      # POST connect PAT, DELETE disconnect
│   │       │   ├── device/
│   │       │   │   ├── start/route.ts  # POST start OAuth device-flow login
│   │       │   │   └── poll/route.ts   # POST poll pending device-flow login
│   │       │   ├── github/
│   │       │   │   ├── repos/route.ts      # GET repositories visible to connected account
│   │       │   │   └── branches/route.ts   # GET branches of a candidate repo
│   │       │   ├── sync/route.ts       # POST trigger backup (all or single stash)
│   │       │   ├── status/route.ts     # GET config summary + per-stash sync states
│   │       │   └── log/route.ts        # GET recent sync log
│   │       ├── openapi/route.ts        # GET OpenAPI schema
│   │       ├── version/route.ts        # GET version info
│   │       ├── mcp-spec/route.ts       # GET MCP specification
│   │       ├── mcp-onboarding/route.ts # GET MCP onboarding guide
│   │       ├── agent-skill/route.ts    # GET SKILL.md for AI agents (text from agent-guide.ts)
│   │       └── mcp-tools/route.ts      # GET MCP tool summaries
│   ├── server/                 # Server-side logic (used by API route handlers)
│   │   ├── db.ts               # SQLite database layer (ClawStashDB class)
│   │   ├── db-schema.ts        # SQLite table / index definitions
│   │   ├── db-migrations.ts    # Schema migrations runner
│   │   ├── db-types.ts         # Shared DB row / domain types
│   │   ├── db-access-check.ts  # Fail-fast guard: actionable error when the SQLite path is not writable
│   │   ├── singleton.ts        # DB singleton with globalThis for HMR protection
│   │   ├── auth.ts             # Auth utility (token extraction, validation, scope checking)
│   │   ├── request-body.ts     # Reads a request body within its limit (JSON, import, MCP)
│   │   ├── response-headers.ts # Headers of every answer, for middleware.ts and next.config.ts
│   │   ├── auth-rate-limit.ts  # In-memory per-client rate limiter (login, token-validate, session)
│   │   ├── trusted-proxy.ts    # Which `X-Forwarded-*` entry counts (`TRUST_PROXY`), for routes and middleware.ts
│   │   ├── log-sanitize.ts     # Strip control/bidi chars from request-derived values (IP, UA) before logging
│   │   ├── detect-language.ts  # Filename → language tag (server persistence)
│   │   ├── file-encoding.ts    # Per-file encoding + attachment rules (base64 check, decoded size, raw content types)
│   │   ├── shared-text.ts      # Shared text constants (PURPOSE)
│   │   ├── agent-guide.ts      # Single source of the agent-facing text (MCP instructions, SKILL.md, onboarding guide, /llms.txt)
│   │   ├── server-info.ts      # Pure `get_server_info` payload builder (MCP)
│   │   ├── tool-defs.ts        # MCP tool definitions (Zod schemas + descriptions)
│   │   ├── mcp-server.ts       # MCP server factory (scope gate, guides, spec tools)
│   │   ├── mcp-tools.ts        # Handlers of the stash tools
│   │   ├── mcp-format*.ts      # What the tools answer: one stash, lists and search, knowledge
│   │   ├── mcp-file-part.ts    # Section or line range of a file
│   │   ├── mcp-spec.ts         # MCP spec generator (z.toJSONSchema + OpenAPI data types)
│   │   ├── mcp.ts              # MCP server stdio transport entry point
│   │   ├── openapi.ts          # OpenAPI 3.0 schema generator
│   │   ├── openapi-knowledge.ts # Its parts for lists, state, links, overview, versions
│   │   ├── openapi-admin.ts    # Its admin routes: login, session, export, import
│   │   ├── openapi-parts.ts    # Builders of the document; `needs(scope, …)` adds security, 401, 403
│   │   ├── answer-rows.ts      # Table rows that answer a search, for REST and MCP
│   │   ├── import-knowledge.ts # Checks links and map places of an import ZIP
│   │   ├── validation.ts       # Zod schemas for API input validation + size limits
│   │   ├── version.ts          # Version check utility (build info + GitHub latest commit)
│   │   ├── stores/             # Persistence stores split out from db.ts
│   │   │   ├── _fts-query.ts   # Query phrases + limit on overlapping ones
│   │   │   ├── _fts-snippet.ts # Match snippets: bounded port of FTS5 snippet()
│   │   │   ├── _fts-tokenizer.ts # SQLite's FTS5 tokenizer callable from JS
│   │   │   ├── _search-query.ts # Query -> phrases; all words, then any word
│   │   │   ├── _search-places.ts # Where in a file a hit stands (+ _search-lines.ts, _search-markers.ts)
│   │   │   ├── _search-snippets.ts # Snippets per field of a hit
│   │   │   ├── _parsers.ts     # Shared defensive parsers + pagination clamp for stash data model
│   │   │   ├── _token-hash.ts  # Shared token hashing helper
│   │   │   ├── backup-store.ts # BackupStore: backup settings, sync state, log persistence
│   │   │   ├── list-query.ts   # List with filters, orders and cursor (`findStashes`)
│   │   │   ├── login-device-store.ts # Signed mark of a browser that has logged in before
│   │   │   ├── search-store.ts # SearchStore: FTS5 full-text search operations
│   │   │   ├── session-store.ts # Admin session CRUD
│   │   │   ├── store-hints.ts  # What could be tidied: ended by name, similar tags
│   │   │   ├── token-store.ts  # API token CRUD
│   │   │   ├── version-store.ts # VersionStore: version history + diff operations
│   │   │   └── __tests__/      # Store unit tests (vitest)
│   │   ├── knowledge/          # Links, ties, facts, changes, map (key-patterns.md -> Knowledge Index)
│   │   │   ├── index.ts            # `Knowledge`, the only door: `db.knowledge`
│   │   │   ├── builder.ts          # Background work, one stash per slice (+ slices.ts, readiness.ts)
│   │   │   ├── index-store.ts      # What a text holds: words, names, addresses (+ stash-reader.ts, fts.ts)
│   │   │   ├── mentions.ts         # Which stash names which other (+ name-index.ts, name-watch.ts)
│   │   │   ├── tie-store.ts        # Ties between stashes and their reasons (+ tie-signs.ts)
│   │   │   ├── fact-store.ts       # Rows of Markdown tables
│   │   │   ├── fact-answer.ts      # Rows that answer a search
│   │   │   ├── fact-check.ts       # Other stashes that name a lower version (+ fact-statements.ts)
│   │   │   ├── change-store.ts     # What changed since a date, with values (+ change-files.ts, changed-at.ts)
│   │   │   ├── map-store.ts        # Places on the map (+ map-rank.ts; map-window.ts and map-times.ts for the last N days and `auto`)
│   │   │   ├── overview.ts         # Answer of the overview
│   │   │   ├── activity.ts         # Reads and writes from the access log (+ reads.ts)
│   │   │   ├── link-store.ts       # Links set by agents
│   │   │   ├── state.ts            # `metadata.state`, the only reader and writer
│   │   │   ├── ended.ts            # When a stash counts as ended, in SQL and JS
│   │   │   ├── seen.ts             # Date up to which changes are seen
│   │   │   ├── cards.ts            # What every view of a stash shows (+ short-names.ts)
│   │   │   ├── rules/              # Pure rules without a database; `caps.ts` holds their version
│   │   │   └── __tests__/          # Knowledge tests (vitest)
│   │   ├── backup/             # GitHub backup service layer
│   │   │   ├── backup-crypto.ts    # AES-256-GCM encryption for stored GitHub token
│   │   │   ├── backup-scheduler.ts # BackupScheduler: mutation-debounce + interval sync
│   │   │   ├── backup-service.ts   # BackupService: Git Data API sync engine
│   │   │   ├── device-poll.ts      # Pure device-flow poll-response handling (unit-tested)
│   │   │   ├── device-sessions.ts  # OAuth device-flow session management (in-memory)
│   │   │   ├── github-client.ts    # GitHubClient: REST calls (repos, branches, Git Data API)
│   │   │   └── __tests__/          # Backup unit tests (vitest)
│   │   └── __tests__/          # Server unit tests (vitest); `fixtures/` holds a store of schema 14
│   ├── ui/                     # Web GUI, one folder per screen (key-patterns.md -> Web GUI)
│   │   ├── app/                # The shell
│   │   │   ├── entry.ts            # Start of the chunk: asks ahead (ahead.ts), then App.tsx
│   │   │   ├── App.tsx             # Screen of the address, crash guard, login
│   │   │   ├── parts.ts            # Which screen lies in which chunk
│   │   │   ├── route.ts, nav.ts    # Addresses; history with scroll places and focus (+ Link, Screen, useRoute)
│   │   │   ├── useLoad.ts, useSession.ts, store.tsx  # Answers of the server, login, what all screens share
│   │   │   ├── layers.ts, useKeys.ts, keepFocus.ts   # Esc, keys, focus (+ fieldKeys.ts)
│   │   │   ├── toast.ts, useUnsaved.ts # Notices with Undo, drafts on the way out
│   │   │   ├── boot.ts, theme.ts, shown.ts # Before the first paint, light and dark, after the first screen
│   │   │   ├── TopBar, SearchField, PlusMenu, Help, Login, Lost, Toasts (.tsx) # What is drawn around a screen
│   │   │   └── theme.css           # Colour tokens; buttons, fields, layers, changes, forced colours (.css) for all screens
│   │   ├── map/                # Start page: main stashes and what hangs on them
│   │   │   ├── layout.ts, model.ts, look.ts, plan.ts # Places, data, what a sign says, all together; pure
│   │   │   ├── span.ts, levels.ts, useOverview.ts, Zoom.tsx # The time the map looks at: levels, answers, control
│   │   │   ├── zoom/               # Motion between the levels: spring, places, values, engine; no React
│   │   │   ├── useZoom.ts, useWheel.ts, usePinch.ts, usePlans.ts, useRest.ts # The engine on the page, wheel, two fingers, pictures ahead
│   │   │   └── Plane.tsx, useRoom.ts, List.tsx # The map and its room; the list where that is too low
│   │   ├── table/              # All stashes: Grid.tsx, PhoneRows.tsx, Filter.tsx, SelectionBar.tsx
│   │   ├── search/             # Results.tsx: AnswerRows, HitList, Reader (the place beside the list)
│   │   ├── stash/              # One stash: Head, Tabs and one file per tab (*Tab.tsx)
│   │   │   ├── FileList.tsx        # The files left of the text in a wide window
│   │   │   ├── frame.tsx, tabs.css, Views.tsx, Pager.tsx # The row of the tabs: what a tab puts there, full window
│   │   │   ├── useAway.ts, edges.css # The band over the text comes and goes; scroll bars
│   │   │   ├── parts.ts, measure.ts, pack.ts, layout.ts, place.ts # The page as one file or as columns that turn
│   │   │   └── comparison.ts, inPage.ts, page{Merge,Words,Fold,Parts}.ts # Changes, inside the finished page
│   │   ├── edit/               # Editor: useEditor.ts, form.ts, draft.ts, merge.ts, history.ts, TextEditor.tsx
│   │   ├── settings/           # Board of areas: Tokens, Backup*, Agents, Storage*, Mcp, Rest, General, About
│   │   ├── content/            # Content.tsx: draws a file as page or source (Markdown, HTML, Mermaid, code)
│   │   ├── diff/               # Changed lines of two texts
│   │   ├── shared/             # Menu, Seg, Sure, Dialog, Bars, icons, dates, numbers, words of a search, chunks (part.ts, NoPart.tsx)
│   │   ├── */kept.css          # Look of the components from src/components/ in that folder
│   │   └── __tests__/          # Rules for style sheets, contrast of the colours; each folder has its own tests
│   ├── fonts/                  # Two fonts (woff2, with licences) and `fonts.ts`
│   ├── knowledge-types.ts      # Shapes of the knowledge answers, shared by server and GUI
│   ├── map-days.ts             # Times the map can be zoomed to, shared by server and GUI
│   ├── api.ts                  # API client (fetch wrapper)
│   ├── types.ts                # Shared TypeScript interfaces
│   ├── languages.ts            # PrismJS language detection, mapping, highlighting
│   ├── hooks/
│   │   ├── useClickOutside.ts  # Click-outside detection hook (used by TagCombobox, MetadataEditor)
│   │   ├── useCodeBlockCopy.ts # Delegated click handler + copy state for Markdown code-block copy buttons
│   │   ├── useFocusTrap.ts     # Keep Tab focus inside an open dialog and restore it on close
│   │   ├── useQuickSearchHint.ts # Label of the search shortcut (Ctrl+K / ⌘K), resolved after mount
│   │   └── __tests__/          # Hook unit tests (vitest + @testing-library/react)
│   ├── utils/
│   │   ├── access-log-csv.ts   # CSV export (formula-guarded cells) of the access log entries on screen
│   │   ├── access-log-filter.ts # Source filter (api / mcp / ui) of the access log
│   │   ├── array-move.ts       # Move one array item
│   │   ├── attachment.ts       # Rules for attachment / base64 files (card instead of rendering)
│   │   ├── binary.ts           # Base64 decode / size / download helpers, text-vs-binary decision on upload
│   │   ├── clipboard.ts        # Copy-to-clipboard with fallback for non-HTTPS
│   │   ├── code-copy.ts        # Copy-button markup emitted into the Markdown blob + shared click-target resolver
│   │   ├── code-lines.ts       # Splits highlighted code per line, tags closed and opened again
│   │   ├── constants.ts        # Shared client/server constants
│   │   ├── download.ts         # Client-side text-file download via a temporary object URL (no server round-trip)
│   │   ├── editor-draft.ts     # Drafts of the editor in localStorage: shape, size limit, age
│   │   ├── favorites.ts        # Favorite-stash localStorage helpers
│   │   ├── file-import.ts      # Drop/pick file reading for the editor: filename sanitization, caps, rejection reasons
│   │   ├── format.ts           # Bytes, build version, plural
│   │   ├── html.ts             # HTML escaping
│   │   ├── html-preview.ts     # Builds the `srcDoc` document of an HTML file's preview iframe
│   │   ├── link-click.ts       # `isModifiedClick()` -- let the browser handle Ctrl/Cmd/Shift/middle-click on links
│   │   ├── markdown.ts         # `sanitizeHtml()`: the sanitiser for HTML out of a stash
│   │   ├── markdown-classes.ts # Class allowlist for sanitized Markdown HTML (renderer-emitted classes only)
│   │   ├── mermaid.ts          # Lazy-loaded Mermaid renderer (shared util for .mmd files + inline ```mermaid blocks)
│   │   ├── mermaid-hydrate.ts  # Hydrate inline ```mermaid placeholders inside rendered Markdown HTML
│   │   ├── mermaid-zoom.ts     # Per-diagram zoom persistence in localStorage (LRU-capped)
│   │   ├── nested-modal.ts     # Tell an app-opened modal apart from user-authored dialog markup in content
│   │   ├── platform.ts         # Platform detection for keyboard-shortcut labels
│   │   ├── recent-searches.ts  # Recent searches (localStorage)
│   │   ├── recent-views.ts     # Recently read stashes (localStorage)
│   │   ├── stash-bundle.ts     # One stash as one text: copy and download of the whole stash
│   │   ├── stash-url.ts        # Build a shareable deep-link URL for a stash
│   │   ├── svg-sanitize.ts     # Defense-in-depth sanitizer for rendered Mermaid SVG before innerHTML
│   │   ├── user-agent.ts       # Short client label (browser + major version, or first product token) for access log rows
│   │   └── __tests__/          # Util unit tests (vitest)
│   └── components/             # Parts the GUI builds on; their look is in src/ui/*/kept.css
│       ├── ErrorBoundary.tsx   # Crash guard: retry / reload / start page
│       ├── MarkdownBody.tsx    # Memoised renderer for pre-sanitised Markdown HTML
│       ├── MermaidDiagram.tsx  # React wrapper around renderMermaid() for .mmd files: zoom, full screen
│       ├── version-diff-utils.ts # Pure line and word diff (jsdiff)
│       ├── viewer/
│       │   ├── HtmlPreview.tsx # Sandboxed iframe preview of an HTML file (no allow-scripts)
│       │   └── html-preview-copy.ts # App-owned copy behavior bound to the preview document's `data-clawstash-copy` buttons
│       ├── editor/
│       │   ├── TagCombobox.tsx # Tag input with autocomplete dropdown
│       │   └── MetadataEditor.tsx # Key-value editor with suggestions
│       ├── shared/             # CommitLink.tsx (short SHA to GitHub), icons.tsx
│       └── api/api-data.ts     # MCP configs, onboarding prompt, REST reference as text
└── data/                       # SQLite database directory (gitignored)
````

<!-- Generated by claude-code-optimizer v1.111.0 -->
