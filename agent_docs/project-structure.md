# Project Structure

Offloaded from `CLAUDE.md`, which keeps only the top-level skeleton (budgets: `agent_docs/context_budget.md`). Update this file when files are added, moved, or removed.

````
clawstash/
├── package.json                # Dependencies and scripts
├── package-lock.json           # npm lockfile -- always committed; CI/Docker install with `npm ci`
├── tsconfig.json               # TypeScript config (strict, ES2022, Next.js plugin, @/* path alias)
├── next.config.ts              # Next.js config (standalone output, better-sqlite3 external)
├── vitest.config.ts            # Vitest config (node env, @/* alias, src/**/*.{test,spec}.{ts,tsx})
├── vitest.setup.ts             # Vitest setup file: in-memory Storage where Node's own shadows jsdom's (development-notes.md)
├── eslint.config.js            # ESLint 9 flat config -- correctness rules only, never formatting (development-notes.md -> Linter scope)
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
│   ├── key-patterns.md         # Full pattern reference, index of the top 3 first (CLAUDE.md only points here)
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
│   ├── mcp.md                  # MCP tools, token-efficient patterns, transport options
│   ├── deployment.md           # Docker, production, CI/CD, GHCR setup
│   ├── authentication.md       # Admin login, API tokens, scopes, security
│   ├── backup.md               # GitHub backup feature: setup, sync semantics, security
│   ├── openclaw-onboarding-prompt.md  # Copy-paste onboarding prompt for OpenClaw agents
│   ├── ARCHITECTURE.mmd        # Mermaid source of the architecture diagram
│   └── adr/                    # Architecture Decision Records
│       ├── 0001-record-architecture-decisions.md
│       └── 0002-github-backup-architecture.md
├── .claude/
│   ├── settings.json           # Tier-1 hooks (session start, context budget, quality-config guard) + trigger allowlist
│   ├── loop.md                 # Default prompt for a bare `/loop`
│   ├── agents/                 # Orca seats: opus-{high,xhigh,max,medium}
│   └── skills/                 # Agent workflow skills: done, pr, basic-review, basic-sec-review, rollback, ci, stuck, beacon, scheduler, orca, lhf, issue-roundtrip, security-roundtrip, ui-mockup, bug-roundtrip, verify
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
│   └── verify-html-preview-copy.mjs  # Opt-in browser acceptance of the HTML preview's copy buttons (README.md)
├── public/                     # Next.js static assets
├── src/
│   ├── middleware.ts            # Next.js middleware (CORS, security headers)
│   ├── instrumentation.ts       # Next.js boot hook: starts the GitHub backup scheduler (nodejs runtime only)
│   ├── app/                    # Next.js App Router
│   │   ├── layout.tsx          # Root layout with metadata + global CSS
│   │   ├── page.tsx            # Client component wrapper for <App />
│   │   ├── [...slug]/
│   │   │   └── page.tsx        # Catch-all route for client-side routing
│   │   ├── mcp/
│   │   │   └── route.ts        # MCP Streamable HTTP endpoint (POST/GET/DELETE)
│   │   ├── llms.txt/
│   │   │   └── route.ts        # GET /llms.txt discovery index (unauthenticated, no stash data)
│   │   └── api/                # API Route Handlers
│   │       ├── _helpers.ts     # Shared utilities (checkScope, checkAdmin, getBaseUrl)
│   │       ├── __tests__/      # API helper unit tests (vitest: get-base-url)
│   │       ├── health/route.ts # GET health check (no auth, DB status + stats)
│   │       ├── stashes/
│   │       │   ├── route.ts            # GET (list), POST (create)
│   │       │   ├── stats/route.ts      # GET storage statistics
│   │       │   ├── tags/route.ts       # GET all tags with counts
│   │       │   ├── metadata-keys/route.ts  # GET unique metadata keys
│   │       │   ├── graph/route.ts      # GET tag relationship graph
│   │       │   ├── graph/stashes/route.ts  # GET stash relationship graph
│   │       │   └── [id]/
│   │       │       ├── route.ts        # GET, PATCH, DELETE single stash
│   │       │       ├── access-log/route.ts  # GET access log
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
│   │   ├── auth-rate-limit.ts  # In-memory per-IP rate limiter (login, token-validate, session)
│   │   ├── log-sanitize.ts     # Strip control/bidi chars from request-derived values (IP, UA) before logging
│   │   ├── detect-language.ts  # Filename → language tag (server persistence)
│   │   ├── file-encoding.ts    # Per-file encoding + attachment rules (base64 check, decoded size, raw content types)
│   │   ├── shared-text.ts      # Shared text constants (PURPOSE, TOKEN_EFFICIENT_GUIDE)
│   │   ├── agent-guide.ts      # Single source of the agent-facing text (MCP instructions, SKILL.md, onboarding guide, /llms.txt)
│   │   ├── server-info.ts      # Pure `get_server_info` payload builder (MCP)
│   │   ├── tool-defs.ts        # MCP tool definitions (Zod schemas + descriptions)
│   │   ├── mcp-server.ts       # MCP server factory (imports tool-defs.ts, defines handlers)
│   │   ├── mcp-spec.ts         # MCP spec generator (z.toJSONSchema + OpenAPI data types)
│   │   ├── mcp.ts              # MCP server stdio transport entry point
│   │   ├── openapi.ts          # OpenAPI 3.0 schema generator
│   │   ├── validation.ts       # Zod schemas for API input validation + size limits
│   │   ├── version.ts          # Version check utility (build info + GitHub latest commit)
│   │   ├── stores/             # Persistence stores split out from db.ts
│   │   │   ├── _fts-query.ts   # Query phrases + limit on overlapping ones
│   │   │   ├── _fts-snippet.ts # Match snippets: bounded port of FTS5 snippet()
│   │   │   ├── _fts-tokenizer.ts # SQLite's FTS5 tokenizer callable from JS
│   │   │   ├── _parsers.ts     # Shared defensive parsers + pagination clamp for stash data model
│   │   │   ├── _token-hash.ts  # Shared token hashing helper
│   │   │   ├── backup-store.ts # BackupStore: backup settings, sync state, log persistence
│   │   │   ├── search-store.ts # SearchStore: FTS5 full-text search operations
│   │   │   ├── session-store.ts # Admin session CRUD
│   │   │   ├── token-store.ts  # API token CRUD
│   │   │   ├── version-store.ts # VersionStore: version history + diff operations
│   │   │   └── __tests__/      # Store unit tests (vitest)
│   │   ├── backup/             # GitHub backup service layer
│   │   │   ├── backup-crypto.ts    # AES-256-GCM encryption for stored GitHub token
│   │   │   ├── backup-scheduler.ts # BackupScheduler: mutation-debounce + interval sync
│   │   │   ├── backup-service.ts   # BackupService: Git Data API sync engine
│   │   │   ├── device-poll.ts      # Pure device-flow poll-response handling (unit-tested)
│   │   │   ├── device-sessions.ts  # OAuth device-flow session management (in-memory)
│   │   │   ├── github-client.ts    # GitHubClient: REST calls (repos, branches, Git Data API)
│   │   │   └── __tests__/          # Backup unit tests (vitest)
│   │   └── __tests__/          # Server unit tests (vitest, e.g. mcp-spec)
│   ├── App.tsx                 # Main app component, state management
│   ├── api.ts                  # API client (fetch wrapper)
│   ├── types.ts                # Shared TypeScript interfaces
│   ├── languages.ts            # PrismJS language detection, mapping, highlighting
│   ├── hooks/
│   │   ├── useClipboard.ts     # useClipboard + useClipboardWithKey hooks
│   │   ├── useClickOutside.ts  # Click-outside detection hook (used by Sidebar, TagCombobox, MetadataEditor)
│   │   ├── useBodyScrollLock.ts # Lock background scrolling while a modal/overlay is open
│   │   ├── useCodeBlockCopy.ts # Delegated click handler + copy state for Markdown code-block copy buttons
│   │   ├── useFocusTrap.ts     # Keep Tab focus inside an open dialog and restore it on close
│   │   ├── useMaximizedFile.ts # Viewer file maximized to the viewport, focus restored to the trigger on restore
│   │   ├── usePngExport.ts     # "Save canvas as PNG" button state, shared by the two graph views
│   │   ├── useQuickSearchHint.ts # Platform-aware quick-search shortcut label (Ctrl+K / ⌘K), resolved after mount
│   │   ├── useScrollMemory.ts  # Per-view scroll offset of the shared <main> (dashboard keeps its place, keyed on the list)
│   │   └── __tests__/          # Hook unit tests (vitest + @testing-library/react)
│   ├── utils/
│   │   ├── access-log-csv.ts  # CSV export (formula-guarded cells) of the Access Log entries on screen
│   │   ├── access-log-filter.ts  # Client-side source filtering (api / mcp / ui chips) for the Access Log tab
│   │   ├── array-move.ts       # Move one array item; keeps the editor's files and row ids in step
│   │   ├── archived.ts         # localStorage persistence for the "show archived" dashboard toggle
│   │   ├── attachment.ts       # Viewer rules for attachment / base64 files (card instead of rendering)
│   │   ├── auto-collapse.ts    # Per-browser "auto-collapse long files" threshold for the viewer
│   │   ├── binary.ts           # Base64 decode / size / download helpers, text-vs-binary decision on upload
│   │   ├── clipboard.ts        # Copy-to-clipboard with fallback for non-HTTPS
│   │   ├── code-copy.ts        # Copy-button markup emitted into the Markdown blob + shared click-target resolver
│   │   ├── code-lines.ts       # Line numbers for the raw code view (splits the highlighted blob per line)
│   │   ├── constants.ts        # Shared client/server constants
│   │   ├── contrast.ts         # Pick a readable label colour for text drawn onto canvas node shapes
│   │   ├── download.ts         # Client-side text-file download via a temporary object URL (no server round-trip)
│   │   ├── dpr.ts              # Watch `devicePixelRatio` changes so canvas bitmaps stay crisp
│   │   ├── editor-draft.ts     # Crash-recovery draft of the stash editor in localStorage, offered back on reopen
│   │   ├── favorites.ts        # Favorite-stash localStorage helpers
│   │   ├── file-import.ts      # Drop/pick file reading for the editor: filename sanitization, caps, rejection reasons
│   │   ├── format.ts           # Date formatting (formatDate, formatDateTime, formatRelativeTime)
│   │   ├── graph-nav.ts        # Pure decision for leaving the graph view -- origin stash vs. dashboard
│   │   ├── highlight.ts        # Split text into matched/unmatched segments to <mark> search terms
│   │   ├── html.ts             # HTML sanitization helpers
│   │   ├── html-preview.ts     # Builds the `srcDoc` document of an HTML file's preview iframe
│   │   ├── link-click.ts       # `isModifiedClick()` -- let the browser handle Ctrl/Cmd/Shift/middle-click on SPA `<a href>` rows
│   │   ├── markdown.ts         # Markdown rendering for descriptions (Marked + sanitization)
│   │   ├── markdown-classes.ts # Class allowlist for sanitized Markdown HTML (renderer-emitted classes only)
│   │   ├── mermaid.ts          # Lazy-loaded Mermaid renderer (shared util for .mmd files + inline ```mermaid blocks)
│   │   ├── mermaid-hydrate.ts  # Hydrate inline ```mermaid placeholders inside rendered Markdown HTML
│   │   ├── mermaid-zoom.ts     # Per-diagram zoom persistence in localStorage (LRU-capped)
│   │   ├── nav-guard.ts        # Pure popstate decision for the dirty-editor back-navigation guard
│   │   ├── nested-modal.ts     # Tell an app-opened modal apart from user-authored dialog markup in content
│   │   ├── platform.ts         # SSR-safe platform detection for keyboard-shortcut labels
│   │   ├── quick-search-gate.ts # Whether Ctrl/Cmd/Alt+K may toggle the quick-search overlay right now
│   │   ├── recent-searches.ts  # Recent quick-search queries MRU list (localStorage) for the search overlay
│   │   ├── recent-views.ts     # Recently-viewed stashes MRU list (localStorage) for the search overlay
│   │   ├── settings-route.ts   # Settings section <-> `/settings/...` path (deep links)
│   │   ├── sidebar-width.ts    # Persisted sidebar width (localStorage) + clamp/bounds helpers
│   │   ├── sort.ts             # Dashboard sort-order state + pure sort helper
│   │   ├── stash-bundle.ts     # One stash as one text blob: "Copy All" text + bundle download filename
│   │   ├── stash-neighbors.ts  # Previous / next stash in the list order, for the viewer's step buttons and `k` / `j`
│   │   ├── stash-url.ts        # Build a shareable deep-link URL for a stash
│   │   ├── svg-sanitize.ts     # Defense-in-depth sanitizer for rendered Mermaid SVG before innerHTML
│   │   ├── user-agent.ts       # Short client label (browser + major version, or first product token) for Access Log rows
│   │   └── __tests__/          # Util unit tests (vitest)
│   ├── components/
│   │   ├── ErrorBoundary.tsx   # Top-level crash guard around the SPA: retry / reload / back-to-dashboard fallback
│   │   ├── Sidebar.tsx         # Left sidebar with search, tag filter, stash list, settings nav
│   │   ├── SidebarResizer.tsx  # Drag + keyboard resize handle on the sidebar edge (utils/sidebar-width.ts)
│   │   ├── Footer.tsx          # App footer with version (fetched from /api/version), build info toggle
│   │   ├── Dashboard.tsx       # Home view with grid/list of stash cards
│   │   ├── GraphViewer.tsx     # Force-directed tag graph visualization (canvas-based)
│   │   ├── graph/graph-utils.ts # GraphViewer's pure helpers: clusters, initial layout, physics step
│   │   ├── KeyboardShortcutsHelp.tsx  # Modal overlay listing all keyboard shortcuts
│   │   ├── MarkdownBody.tsx    # Memoised renderer for pre-sanitised Markdown HTML
│   │   ├── StashCard.tsx       # Individual stash card component
│   │   ├── StashBackupControls.tsx  # Per-stash backup opt-out toggle + last-synced status
│   │   ├── StashViewer.tsx     # Stash detail view with file display, TOC, access log, version history
│   │   ├── viewer/             # StashViewer sub-components
│   │   │   ├── AttachmentCard.tsx # File card shown in place of an attachment's content
│   │   │   ├── FileUpdatedAt.tsx # "updated 3d ago" next to a file name
│   │   │   ├── HtmlPreview.tsx # Sandboxed iframe preview of an HTML file (no allow-scripts)
│   │   │   ├── html-preview-copy.ts # App-owned copy behavior bound to the preview document's `data-clawstash-copy` buttons
│   │   │   └── __tests__/      # Viewer sub-component unit tests (vitest)
│   │   ├── StashGraphCanvas.tsx # Stash graph canvas component
│   │   ├── VersionHistory.tsx  # Version history list, Confluence-style inline comparison radios, restore button
│   │   ├── VersionDiff.tsx     # GitHub-style diff view (green/red) using jsdiff
│   │   ├── version-diff-utils.ts # Pure diff utilities extracted from VersionDiff (unit-tested)
│   │   ├── __tests__/          # Component unit tests (vitest: version-diff-utils, MarkdownBody, StashCard, SearchOverlay, StashViewer)
│   │   ├── SearchOverlay.tsx   # Ctrl/Cmd+K (also Alt+K) quick search overlay with keyboard navigation
│   │   ├── LoginScreen.tsx     # Password login gate
│   │   ├── MermaidDiagram.tsx  # React wrapper around renderMermaid() for .mmd files
│   │   ├── Settings.tsx        # Settings/admin area (general, API, storage, about)
│   │   ├── shared/
│   │   │   ├── icons.tsx       # Shared Octicon-style icons
│   │   │   ├── CommitLink.tsx  # Short-SHA link to a backup commit on GitHub
│   │   │   ├── RelativeTime.tsx # Human-readable relative-time display (e.g. "3 minutes ago")
│   │   │   └── Spinner.tsx     # Loading spinner animation
│   │   ├── settings/           # Settings sub-components (GitHub backup, viewer preference)
│   │   │   ├── AutoCollapseCard.tsx # Auto-collapse threshold for long files (utils/auto-collapse.ts)
│   │   │   ├── BackupSection.tsx # Settings → GitHub Backup: tab container (Connection / Target & Schedule / Activity / Sync Log)
│   │   │   ├── BackupConnectCard.tsx # GitHub connection (OAuth device flow + PAT fallback)
│   │   │   ├── BackupTargetCard.tsx # Target repo/branch, schedule, delete mode, commit author form
│   │   │   ├── BackupActivityCard.tsx # Health summary, "Back up all now", per-stash sync states
│   │   │   └── BackupLogCard.tsx # Recent sync log table
│   │   ├── api/                # API management sub-components
│   │   │   ├── ApiManager.tsx  # Tab container: Tokens/REST/MCP tabs
│   │   │   ├── TokensTab.tsx   # Token CRUD + Quick Access spec copy
│   │   │   ├── RestTab.tsx     # REST API docs, Swagger explorer, examples
│   │   │   ├── McpTab.tsx      # MCP Server config, tools, examples
│   │   │   ├── SwaggerViewer.tsx # Swagger UI lazy-loader
│   │   │   ├── CodeExample.tsx # Titled code snippet with a one-click copy button
│   │   │   ├── SpecPreview.tsx # Spec text preview with spinner + fetch-failure state
│   │   │   ├── api-data.ts    # Static data: endpoints, tools, scope labels, spec generators
│   │   │   ├── icons.tsx       # API-specific icons
│   │   │   ├── useCopyToast.ts # Copy toast hook
│   │   │   └── __tests__/      # API sub-component unit tests (vitest: api-data)
│   │   └── editor/             # Stash editor sub-components
│   │       ├── StashEditor.tsx # Main create/edit form with file management
│   │       ├── AttachmentCard.tsx # Card in place of the code editor for a binary file
│   │       ├── FileCodeEditor.tsx # PrismJS code editor wrapper
│   │       ├── TagCombobox.tsx # Tag input with autocomplete dropdown
│   │       ├── MetadataEditor.tsx # Key-value editor with suggestions
│   │       └── __tests__/      # Editor unit tests (vitest: FileCodeEditor, StashEditor.duplicate, metadata-entries)
│   └── styles/
│       ├── app.css             # Global styles (CSS custom properties)
│       └── editor-attachments.css # Editor attachment switch + binary file card
└── data/                       # SQLite database directory (gitignored)
````

<!-- Generated by claude-code-optimizer v1.107.1 -->
