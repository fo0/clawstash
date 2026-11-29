import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import type { Stash, StashFile, AccessLogEntry } from '../types';
import { api } from '../api';
import {
  highlightCode,
  resolvePrismLanguage,
  detectLanguageFromContent,
  isRenderableLanguage,
  getLanguageDisplayName,
} from '../languages';
import RelativeTime from './shared/RelativeTime';
import { useClipboard, useClipboardWithKey } from '../hooks/useClipboard';
import {
  CopyIcon,
  CheckIcon,
  XIcon,
  StarIcon,
  DownloadIcon,
  ScreenFullIcon,
  ScreenNormalIcon,
} from './shared/icons';
import VersionHistory from './VersionHistory';
import { Marked } from 'marked';
import { renderDescriptionMarkdown, isUnsafeUrl, sanitizeHtml } from '../utils/markdown';
import { hydrateMermaidPlaceholders, encodeMermaidSource } from '../utils/mermaid-hydrate';
import { wrapCodeBlockWithCopy } from '../utils/code-copy';
import { toNumberedLinesHtml } from '../utils/code-lines';
import { useCodeBlockCopy } from '../hooks/useCodeBlockCopy';
import { useMaximizedFile } from '../hooks/useMaximizedFile';
import { DELETE_CONFIRM_TIMEOUT_MS } from '../utils/constants';
import { downloadTextFile } from '../utils/download';
import { downloadStashFile, fileDataSize } from '../utils/binary';
import { isAttachmentFile, isBinaryFile } from '../utils/attachment';
import {
  autoCollapsedFileIds,
  carryCollapsedFileIds,
  getAutoCollapseLines,
} from '../utils/auto-collapse';
import { buildHtmlPreview } from '../utils/html-preview';
import {
  ACCESS_SOURCES,
  countBySource,
  filterBySource,
  hasMixedSources,
  type AccessSourceFilter,
} from '../utils/access-log-filter';
import { formatBytes } from '../utils/format';
import { escapeHtml } from '../utils/html';
import { containsAppModal } from '../utils/nested-modal';
import { buildCurlCommand, buildStashUrl } from '../utils/stash-url';
import { buildAllFilesText, bundleFilename } from '../utils/stash-bundle';
import { accessLogCsvFilename, buildAccessLogCsv } from '../utils/access-log-csv';
import { userAgentLabel } from '../utils/user-agent';
import type { StashNeighbors } from '../utils/stash-neighbors';
import MermaidDiagram from './MermaidDiagram';
import MarkdownBody from './MarkdownBody';
import Spinner from './shared/Spinner';
import StashBackupControls from './StashBackupControls';
import AttachmentCard from './viewer/AttachmentCard';
import FileUpdatedAt from './viewer/FileUpdatedAt';
import HtmlPreview from './viewer/HtmlPreview';

interface Props {
  stash: Stash;
  onEdit: () => void;
  /**
   * Open the editor pre-filled with a copy of this stash. Reusing an existing
   * stash as a template previously meant copying every file by hand.
   */
  onDuplicate: () => void;
  onDelete: (id: string) => void;
  onArchive: (id: string, archived: boolean) => void;
  onBack: () => void;
  onAnalyzeStash: (id: string) => void;
  /**
   * Apply a tag filter and return to the dashboard. The tag chips below the
   * header carry `.stash-tag`, which is styled with `cursor: pointer` and a
   * hover state (shared with the clickable chips on `StashCard`) — without a
   * handler they looked interactive but did nothing.
   */
  onFilterTag: (tag: string) => void;
  /**
   * Whether this stash is pinned to the top of the dashboard. Favoriting was
   * previously reachable only from the dashboard card, so the moment a stash
   * turns out to be worth keeping — while reading it — the user had to go
   * back and hunt for its card. Same localStorage-backed state as the card.
   */
  isFavorite: boolean;
  onToggleFavorite: (id: string) => void;
  /**
   * The stashes either side of this one in the dashboard / sidebar order, or
   * `null` when this stash is not in that list. Drives the Previous / Next
   * buttons and the `k` / `j` hotkeys, so a run of stashes can be read without
   * going back to the list between each one.
   */
  neighbors?: StashNeighbors | null;
  /** Open another stash in the viewer (the shell's regular select path). */
  onOpenStash?: (id: string) => void;
  onStashUpdated?: (stash: Stash) => void;
  // Fired specifically when a previous version is restored from the history
  // tab, so the shell can surface a success toast. Restoring previously gave
  // no confirmation, unlike save / archive / delete which all show one.
  onVersionRestored?: (stash: Stash) => void;
}

function SourceBadge({ source }: { source: string }) {
  const labels: Record<string, { label: string; className: string; tooltip: string }> = {
    api: { label: 'API', className: 'source-badge source-api', tooltip: 'Accessed via REST API' },
    mcp: {
      label: 'MCP',
      className: 'source-badge source-mcp',
      tooltip: 'Accessed via MCP (Model Context Protocol)',
    },
    ui: { label: 'UI', className: 'source-badge source-ui', tooltip: 'Accessed via Web Dashboard' },
  };
  const info = labels[source] || { label: source, className: 'source-badge', tooltip: source };
  return (
    <span className={info.className} title={info.tooltip}>
      {info.label}
    </span>
  );
}

const RENDER_PREF_KEY = 'clawstash-render-preview';
const ACTIVE_TAB_KEY = 'clawstash-viewer-tab';
const TOC_PREF_KEY = 'clawstash-toc-expanded';
const WRAP_PREF_KEY = 'clawstash-wrap-lines';
const LINE_NUMBERS_PREF_KEY = 'clawstash-line-numbers';

type ViewerTab = 'content' | 'metadata' | 'access-log' | 'history';
const VALID_TABS: ViewerTab[] = ['content', 'metadata', 'access-log', 'history'];

/**
 * How many access-log entries the tab requests at once, and how far "Show more"
 * may widen it. `ACCESS_LOG_MAX` mirrors the server's own ceiling
 * (`Math.min(limit, 1000)` in `api/stashes/[id]/access-log/route.ts`) — asking
 * for more would silently return the same page and leave the button useless.
 */
const ACCESS_LOG_PAGE_SIZE = 100;
const ACCESS_LOG_MAX = 1000;

function getRenderPreference(): boolean {
  try {
    const stored = localStorage.getItem(RENDER_PREF_KEY);
    return stored !== 'false'; // default to true
  } catch {
    return true;
  }
}

function setRenderPreference(enabled: boolean): void {
  try {
    localStorage.setItem(RENDER_PREF_KEY, String(enabled));
  } catch {
    /* ignore */
  }
}

/**
 * Read the persisted "wrap long lines" preference for the raw code view.
 * Defaults to false (long lines scroll horizontally, preserving the original
 * layout). Mirrors the render-preview / TOC preference helpers above.
 */
function getWrapPreference(): boolean {
  try {
    return localStorage.getItem(WRAP_PREF_KEY) === 'true'; // default to false
  } catch {
    return false;
  }
}

function setWrapPreference(enabled: boolean): void {
  try {
    localStorage.setItem(WRAP_PREF_KEY, String(enabled));
  } catch {
    /* ignore */
  }
}

/**
 * Read the persisted "line numbers" preference for the raw code view.
 * Defaults to false, keeping the plain layout; mirrors the wrap preference.
 */
function getLineNumbersPreference(): boolean {
  try {
    return localStorage.getItem(LINE_NUMBERS_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

function setLineNumbersPreference(enabled: boolean): void {
  try {
    localStorage.setItem(LINE_NUMBERS_PREF_KEY, String(enabled));
  } catch {
    /* ignore */
  }
}

/** Read the persisted Table-of-Contents expanded state. Defaults to expanded. */
function getTocPreference(): boolean {
  try {
    return localStorage.getItem(TOC_PREF_KEY) !== 'false'; // default to true
  } catch {
    return true;
  }
}

function setTocPreference(expanded: boolean): void {
  try {
    localStorage.setItem(TOC_PREF_KEY, String(expanded));
  } catch {
    /* ignore */
  }
}

/** Read the last-used viewer tab from localStorage. Defaults to 'content'. */
function getTabPreference(): ViewerTab {
  try {
    const stored = localStorage.getItem(ACTIVE_TAB_KEY);
    if (stored && (VALID_TABS as string[]).includes(stored)) return stored as ViewerTab;
  } catch {
    /* ignore */
  }
  return 'content';
}

function setTabPreference(tab: ViewerTab): void {
  try {
    localStorage.setItem(ACTIVE_TAB_KEY, tab);
  } catch {
    /* ignore */
  }
}

/**
 * Resolve the effective PrismJS language for a file,
 * using content-based detection as fallback.
 */
function resolveEffectiveLanguage(file: StashFile): string {
  // Attachments are never highlighted or rendered — and scanning a large
  // base64 blob for language hints would be wasted work.
  if (isAttachmentFile(file)) return 'text';
  const fromMeta = resolvePrismLanguage(file.language, file.filename);
  if (fromMeta !== 'text') return fromMeta;
  return detectLanguageFromContent(file.content);
}

/**
 * Scroll behavior for explicit programmatic scrolls: honor the user's
 * reduced-motion preference (the CSS `scroll-behavior` override only affects
 * scrolls without an explicit `behavior`).
 */
function preferredScrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

/**
 * Slugify a heading string following GitHub conventions:
 * lowercase, remove non-letter/number/space/hyphen chars, spaces → hyphens.
 * Uses Unicode-aware regex to preserve accented characters (ü, é, etc.).
 */
function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\s-]/gu, '') // keep letters, marks, numbers, connectors, spaces, hyphens
    .trim()
    .replace(/\s+/g, '-'); // collapse spaces → single hyphen
  // Headings with no letters/digits (e.g. "!!!") slug to '', which would
  // produce id="" and an href="#" anchor. Fall back to a stable stub — the
  // caller's duplicate counter disambiguates collisions.
  return slug || 'heading';
}

/**
 * Build a fresh Marked instance whose renderer closes over per-call state.
 *
 * Previously the heading-anchor slug counter (`slugCounts`) and prefix
 * (`headingIdPrefix`) lived as module-level mutable variables that were
 * reset before each `renderMarkdown` call and consumed by a shared
 * `Marked` instance's renderer callbacks. That works in today's
 * synchronous, single-threaded usage but is a foot-gun under React 19
 * concurrent rendering: two interleaved render passes could share a
 * single `slugCounts` map and produce conflicting heading IDs.
 *
 * Building a fresh instance per call keeps the cost trivial (no parse
 * cache to populate; the renderer is just a configured object) while
 * making the state strictly local to one invocation. Closes BACKLOG
 * #43 / #80.
 */
function createMdParser(headingIdPrefix: string): Marked {
  const slugCounts = new Map<string, number>();
  return new Marked({
    breaks: true,
    gfm: true,
    renderer: {
      // GitHub-style heading anchors: each heading gets a slugified id + clickable anchor
      heading({ text, depth, tokens }) {
        let slug = slugify(text);
        const count = slugCounts.get(slug) || 0;
        slugCounts.set(slug, count + 1);
        if (count > 0) slug = `${slug}-${count}`;
        const finalSlug = headingIdPrefix + slug;
        const rendered = this.parser.parseInline(tokens);
        const safeSlug = escapeHtml(finalSlug);
        // tabindex="-1": the anchor is aria-hidden AND invisible until the
        // heading is hovered (`.heading-anchor` is `color: transparent`), so a
        // tab stop here parks focus on something assistive tech is told does
        // not exist and sighted keyboard users cannot see — the classic
        // aria-hidden-focus failure (WCAG 4.1.2 / 2.4.7). Pointer users keep
        // the anchor; it just stops being a tab stop.
        return `<h${depth} id="${safeSlug}"><a class="heading-anchor" href="#${safeSlug}" aria-hidden="true" tabindex="-1">#</a>${rendered}</h${depth}>\n`;
      },
      // Open external links in a new tab; keep anchor links in-page
      link({ href, title, tokens }) {
        // Parse the label's inline tokens (bold, code, escaped HTML, …) like
        // the heading renderer does — the raw `text` field is the unrendered,
        // unescaped source label.
        const label = this.parser.parseInline(tokens);
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
        // Strip dangerous schemes (javascript:/vbscript:/data:text/html, with
        // case + control-char obfuscation) before rendering — defence-in-depth
        // alongside the post-render sanitiser.
        const cleanHref = isUnsafeUrl(href) ? '#' : href;
        if (cleanHref.startsWith('#')) {
          // Prepend current heading prefix so anchors match prefixed heading IDs
          const resolvedHref =
            headingIdPrefix && cleanHref !== '#'
              ? `#${headingIdPrefix}${cleanHref.slice(1)}`
              : cleanHref;
          return `<a href="${escapeHtml(resolvedHref)}"${titleAttr}>${label}</a>`;
        }
        const safeHref = escapeHtml(cleanHref);
        return `<a href="${safeHref}"${titleAttr} target="_blank" rel="noopener noreferrer">${label}</a>`;
      },
      // Custom code renderer: emit a placeholder div for ```mermaid``` blocks
      // (hydrated post-render in StashViewer) and otherwise mimic marked's
      // default <pre><code class="language-X"> output.
      code({ text, lang }) {
        const language = (lang || '').trim().split(/\s+/)[0] || '';
        const lower = language.toLowerCase();
        if (lower === 'mermaid' || lower === 'mmd') {
          const encoded = encodeMermaidSource(text);
          return `<div class="mermaid-placeholder" data-mermaid-source="${encoded}"></div>\n`;
        }
        const source = text.replace(/\n$/, '');
        if (language) {
          // Syntax-highlight fenced blocks like the raw file view does.
          // `resolvePrismLanguage` maps common fence names ("shell" → bash);
          // unmapped names fall through as-is so Prism's own aliases ("js",
          // "py") still resolve. `highlightCode` escape-falls-back when no
          // grammar exists either way.
          const resolved = resolvePrismLanguage(language);
          const grammarKey = resolved !== 'text' ? resolved : lower;
          const body = highlightCode(source, grammarKey) + '\n';
          const pre = `<pre><code class="language-${escapeHtml(language)}">${body}</code></pre>`;
          return wrapCodeBlockWithCopy(pre, source) + '\n';
        }
        return (
          wrapCodeBlockWithCopy(`<pre><code>${escapeHtml(source)}\n</code></pre>`, source) + '\n'
        );
      },
    },
  });
}

/**
 * Render markdown content to sanitized HTML.
 *
 * Builds a fresh Marked instance per call whose renderer closes over a
 * local slug counter — see `createMdParser` for the rationale. Optional
 * `idPrefix` disambiguates heading IDs across multiple files. HTML
 * sanitisation is delegated to the shared `sanitizeHtml` helper so the
 * file-Markdown surface cannot drift from the description-Markdown
 * surface on the dangerous-attribute set.
 */
function renderMarkdown(content: string, idPrefix = ''): string {
  const parser = createMdParser(idPrefix);
  const raw = parser.parse(content, { async: false }) as string;
  return sanitizeHtml(raw);
}

interface TocHeading {
  id: string;
  text: string;
  depth: number;
}

interface TocEntry {
  fileIndex: number;
  filename: string;
  headings: TocHeading[];
}

/**
 * Heading ids inside rendered markdown carry a per-file prefix whenever the
 * stash holds two or more markdown files, so anchors stay unique across files.
 * A lone markdown file keeps its plain ids — links already shared to one of
 * its headings (`#usage`) must keep resolving.
 */
function fileHeadingIdPrefix(fileIndex: number): string {
  return `f${fileIndex}-`;
}

/**
 * A stash with a single markdown file gets a table of contents too, once that
 * file has enough headings to be worth navigating — a long README was the one
 * document the TOC skipped, while two short files always got one. Below this
 * count the TOC would only repeat what fits on screen anyway.
 */
const SINGLE_FILE_TOC_MIN_HEADINGS = 3;

/**
 * Cheap upper bound on what `extractHeadings` can return: rendered h1-h3 tags.
 * Code blocks are escaped, so a literal `<h2` only ever is a real element.
 * Lets a lone file with too few headings skip the second DOM parse the
 * extraction costs — a large heading-less document would pay it for nothing.
 */
function countHeadingTags(html: string): number {
  return html.match(/<h[1-3][\s>]/gi)?.length ?? 0;
}

/**
 * Extract h1–h3 headings from rendered markdown HTML for TOC generation.
 */
function extractHeadings(html: string): TocHeading[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const headings: TocHeading[] = [];
  doc.querySelectorAll('h1, h2, h3').forEach((el) => {
    // Remove the anchor element so its "#" doesn't appear in the text
    const anchor = el.querySelector('.heading-anchor');
    if (anchor) anchor.remove();
    const text = el.textContent?.trim() || '';
    if (el.id && text) {
      // Explicit radix 10 — leading-zero strings are spec-compliantly base 10
      // in modern JS, but the linter (when added) flags missing radix as a
      // code-smell, and being explicit removes any historical ambiguity.
      headings.push({ id: el.id, text, depth: Number.parseInt(el.tagName[1], 10) });
    }
  });
  return headings;
}

/** Renders copy/check/error icon + label based on clipboard state. */
function CopyButtonContent({
  copied,
  failed,
  size = 12,
  labelCopy = 'Copy',
  labelCopied = 'Copied!',
  labelFailed = 'Failed',
}: {
  copied: boolean;
  failed: boolean;
  size?: number;
  labelCopy?: string;
  labelCopied?: string;
  labelFailed?: string;
}) {
  if (copied)
    return (
      <>
        <CheckIcon size={size} /> {labelCopied}
      </>
    );
  if (failed)
    return (
      <>
        <XIcon size={size} /> {labelFailed}
      </>
    );
  return (
    <>
      <CopyIcon size={size} /> {labelCopy}
    </>
  );
}

/**
 * Small "open in new tab" affordance next to an API-endpoint row. The copy
 * buttons hand back the relative path (for curl/scripts); this lets the user
 * load the live endpoint directly without retyping it into the address bar.
 * `noopener noreferrer` per the usual target=_blank safety.
 */
function ApiOpenLink({ path, label }: { path: string; label: string }) {
  return (
    <a
      className="btn btn-sm btn-ghost api-open-link"
      href={path}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
    >
      <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M3.75 2A1.75 1.75 0 0 0 2 3.75v8.5C2 13.216 2.784 14 3.75 14h8.5A1.75 1.75 0 0 0 14 12.25v-3.5a.75.75 0 0 0-1.5 0v3.5a.25.25 0 0 1-.25.25h-8.5a.25.25 0 0 1-.25-.25v-8.5a.25.25 0 0 1 .25-.25h3.5a.75.75 0 0 0 0-1.5Z" />
        <path d="M9.75 2a.75.75 0 0 0 0 1.5h1.69L6.22 8.72a.75.75 0 1 0 1.06 1.06l5.22-5.22v1.69a.75.75 0 0 0 1.5 0v-3.5a.75.75 0 0 0-.75-.75Z" />
      </svg>
    </a>
  );
}

/**
 * Who made an access, as far as the server recorded it: REST and UI hits carry
 * the caller's IP and `User-Agent`, MCP hits carry neither (renders nothing).
 * The row shows a short client label — the IP when there is no user agent —
 * and the tooltip both raw values, so "which agent read this?" has an answer
 * beyond the API / MCP / UI badge.
 */
function AccessLogClient({ ip, userAgent }: { ip?: string | null; userAgent?: string | null }) {
  const label = userAgentLabel(userAgent) ?? ip;
  if (!label) return null;
  const details = [ip && `IP: ${ip}`, userAgent && `User agent: ${userAgent}`].filter(Boolean);
  return (
    <span className="access-log-client" title={details.join('\n')}>
      {label}
    </span>
  );
}

export default function StashViewer({
  stash,
  onEdit,
  onDuplicate,
  onDelete,
  onArchive,
  onBack,
  onAnalyzeStash,
  onFilterTag,
  isFavorite,
  onToggleFavorite,
  neighbors = null,
  onOpenStash,
  onStashUpdated,
  onVersionRestored,
}: Props) {
  const [activeTab, setActiveTab] = useState<ViewerTab>(getTabPreference);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [accessLog, setAccessLog] = useState<AccessLogEntry[]>([]);
  const [logLoading, setLogLoading] = useState(false);
  // Distinguish a failed access-log fetch from a genuinely empty log — a
  // swallowed error previously rendered the same "No access recorded yet."
  // empty state, hiding the failure. `logReloadKey` lets the error's Retry
  // button re-run the fetch effect without leaving the tab.
  const [logError, setLogError] = useState(false);
  const [logReloadKey, setLogReloadKey] = useState(0);
  // How many entries the log tab currently asks for. The fetch was pinned at
  // 100 and the panel rendered the result as if it were the whole log, so a
  // busy stash's older access was unreachable and — worse — invisible.
  const [logLimit, setLogLimit] = useState(ACCESS_LOG_PAGE_SIZE);
  // The limit the entries currently on screen were fetched with. Kept separate
  // from `logLimit` so the "showing N most recent" footer describes the
  // rendered list, not the request in flight — otherwise clicking "Show more"
  // made the footer (and the button under the cursor) vanish until the
  // response landed.
  const [logLoadedLimit, setLogLoadedLimit] = useState(ACCESS_LOG_PAGE_SIZE);
  // Which access channel the log list is narrowed to. Purely a view over the
  // entries already fetched (the endpoint takes no source parameter), so
  // switching chips never refetches and never changes what "the N most recent
  // entries" means.
  const [logSource, setLogSource] = useState<AccessSourceFilter>('all');
  // Raw/Preview is presented as a per-file button, so it behaves like one:
  // `renderOverrides` holds the explicit per-file choices (keyed by file id),
  // and files without one fall back to the persisted default. That default is
  // captured in a ref — deliberately non-reactive — so toggling one file
  // cannot move the other renderable files in the same stash, which is what
  // the single global flag used to do. BACKLOG #126.
  const renderDefaultRef = useRef(getRenderPreference());
  const [renderOverrides, setRenderOverrides] = useState<Record<string, boolean>>({});
  const [wrapLines, setWrapLines] = useState(getWrapPreference);
  const [lineNumbers, setLineNumbers] = useState(getLineNumbersPreference);
  const [tocExpanded, setTocExpanded] = useState(getTocPreference);
  // Files longer than the "auto-collapse" setting start collapsed (Settings →
  // General, per browser). Re-applied per stash in the reset effect below.
  const [collapsedFiles, setCollapsedFiles] = useState<Set<string>>(() =>
    autoCollapsedFileIds(stash.files, getAutoCollapseLines()),
  );
  // The stash and file list the collapse state was last derived from — the
  // reset effect skips its first run, which would only repeat the lazy
  // initial state.
  const collapseStashIdRef = useRef(stash.id);
  const collapseFilesRef = useRef(stash.files);
  // One file at a time can be blown up to fill the viewport (Content tab only).
  const { maximizedFileId, maximizedRef, toggleMaximized, closeMaximized } = useMaximizedFile(
    stash.id,
    stash.files,
    activeTab === 'content',
  );
  const deleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Timestamp of when the delete confirm was armed. A genuine double-click
  // lands both clicks on the same button, which would arm AND confirm in
  // ~100 ms — ignore confirm clicks that arrive implausibly fast.
  const deleteArmedAtRef = useRef(0);
  const filesContainerRef = useRef<HTMLDivElement>(null);
  const pendingScrollIdRef = useRef<string | null>(null);
  const copyAllClipboard = useClipboard();
  const titleClipboard = useClipboard();
  const linkClipboard = useClipboard();
  const fileClipboard = useClipboardWithKey();
  const apiClipboard = useClipboardWithKey();
  /** Filename behind a per-file copy key, for the copy announcement. */
  const fileLabel = (fileId: string) => stash.files.find((f) => f.id === fileId)?.filename;
  // Copy buttons on fenced code blocks inside the (Markdown) description.
  // File Markdown carries its own handler inside `MarkdownBody`.
  const descriptionCodeCopy = useCodeBlockCopy();

  // Memoize resolved languages for all files
  const resolvedLanguages = useMemo(
    () => new Map(stash.files.map((f) => [f.id, resolveEffectiveLanguage(f)])),
    [stash.files],
  );

  // Memoize rendered markdown/HTML output and TOC entries
  const { renderedContent, tocEntries } = useMemo(() => {
    const contentMap = new Map<string, string>();
    const mdFileIndices: number[] = [];
    stash.files.forEach((f, i) => {
      if (resolvedLanguages.get(f.id) === 'markdown') mdFileIndices.push(i);
    });
    const multiMarkdown = mdFileIndices.length >= 2;
    const entries: TocEntry[] = [];

    for (let i = 0; i < stash.files.length; i++) {
      const file = stash.files[i];
      const lang = resolvedLanguages.get(file.id);
      if (lang === 'markdown') {
        const prefix = multiMarkdown ? fileHeadingIdPrefix(i) : '';
        const html = renderMarkdown(file.content, prefix);
        contentMap.set(file.id, html);
        const wantHeadings =
          multiMarkdown || countHeadingTags(html) >= SINGLE_FILE_TOC_MIN_HEADINGS;
        entries.push({
          fileIndex: i,
          filename: file.filename,
          headings: wantHeadings ? extractHeadings(html) : [],
        });
      } else if (lang === 'markup') {
        contentMap.set(file.id, buildHtmlPreview(file.content));
      }
    }
    const showToc =
      multiMarkdown ||
      (entries.length === 1 && entries[0].headings.length >= SINGLE_FILE_TOC_MIN_HEADINGS);
    return { renderedContent: contentMap, tocEntries: showToc ? entries : [] };
  }, [stash.files, resolvedLanguages]);

  // The multi-file table of contents is built from rendered markdown, so it
  // is shown while at least one markdown file is in preview mode — the flag
  // is per file now, not global.
  const anyMarkdownRendered = useMemo(
    () =>
      stash.files.some(
        (f) =>
          resolvedLanguages.get(f.id) === 'markdown' &&
          (renderOverrides[f.id] ?? renderDefaultRef.current),
      ),
    [stash.files, resolvedLanguages, renderOverrides],
  );

  // Memoize Prism-highlighted HTML per file. Without this, every state-driven
  // re-render (collapse toggles, clipboard feedback, …) would re-run
  // highlightCode over all expanded files — noticeable on large stashes.
  const highlightedContent = useMemo(
    () =>
      new Map(
        stash.files
          // Attachments show a file card, never their content.
          .filter((f) => !isAttachmentFile(f))
          .map((f) => [f.id, highlightCode(f.content, resolvedLanguages.get(f.id) || 'text')]),
      ),
    [stash.files, resolvedLanguages],
  );

  // The numbered variant of the same HTML, one `code-line` span per line —
  // only built while line numbers are on. `digits` sizes the number gutter.
  const numberedContent = useMemo(() => {
    if (!lineNumbers) return null;
    const map = new Map<string, { html: string; digits: number }>();
    for (const [id, html] of highlightedContent) {
      const numbered = toNumberedLinesHtml(html);
      map.set(id, { html: numbered.html, digits: String(numbered.lineCount).length });
    }
    return map;
  }, [highlightedContent, lineNumbers]);

  /**
   * Switch ONE file between rendered preview and raw source. The choice is
   * also persisted as the default for the next stash you open (the previous
   * behaviour of the global flag) — `renderDefaultRef` stays frozen for the
   * current stash, so the files already on screen keep their mode.
   */
  const toggleRenderPreview = useCallback((fileId: string, next: boolean) => {
    setRenderOverrides((prev) => ({ ...prev, [fileId]: next }));
    setRenderPreference(next);
  }, []);

  // File ids are per stash, so overrides must not survive a stash switch;
  // re-read the persisted default at the same time.
  useEffect(() => {
    renderDefaultRef.current = getRenderPreference();
    setRenderOverrides((prev) => (Object.keys(prev).length === 0 ? prev : {}));
  }, [stash.id]);

  /** Toggle raw-code line wrapping and persist the choice (global preference). */
  const toggleWrapLines = useCallback(() => {
    setWrapLines((prev) => {
      const next = !prev;
      setWrapPreference(next);
      return next;
    });
  }, []);

  /** Toggle raw-code line numbers and persist the choice (global preference). */
  const toggleLineNumbers = useCallback(() => {
    setLineNumbers((prev) => {
      const next = !prev;
      setLineNumbersPreference(next);
      return next;
    });
  }, []);

  /** Switch tab and persist the choice so the next stash opens on the same tab. */
  const switchTab = useCallback((tab: ViewerTab) => {
    setActiveTab(tab);
    setTabPreference(tab);
  }, []);

  /**
   * Arrow-key navigation inside the tablist (WAI-ARIA Tabs pattern, automatic
   * activation). Combined with the roving tabindex on the buttons this makes
   * the bar a single tab stop: Tab reaches the selected tab, then Left/Right
   * (plus Home/End) move between tabs. Previously every tab was its own tab
   * stop and the arrow keys did nothing, so a keyboard user had to Tab through
   * all four buttons to reach the panel.
   */
  const handleTablistKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const current = VALID_TABS.indexOf(activeTab);
      let nextIndex: number | null = null;
      if (e.key === 'ArrowRight') nextIndex = (current + 1) % VALID_TABS.length;
      else if (e.key === 'ArrowLeft')
        nextIndex = (current - 1 + VALID_TABS.length) % VALID_TABS.length;
      else if (e.key === 'Home') nextIndex = 0;
      else if (e.key === 'End') nextIndex = VALID_TABS.length - 1;
      if (nextIndex === null) return;
      e.preventDefault();
      const next = VALID_TABS[nextIndex];
      switchTab(next);
      // The roving tabindex only updates after the re-render, so move focus on
      // the next frame — otherwise focus would land on a tabindex={-1} button.
      requestAnimationFrame(() => {
        document.getElementById(`viewer-tab-${next}`)?.focus();
      });
    },
    [activeTab, switchTab],
  );

  // Hotkeys 1-4 to switch viewer tabs, `f` to pin / unpin the open stash,
  // `k` / `j` to step to the previous / next stash in the list.
  // Skipped when focus is inside an editable element so the keys are not
  // stolen from inline text inputs.
  const stashId = stash.id;
  const previousId = onOpenStash ? (neighbors?.previous?.id ?? null) : null;
  const nextId = onOpenStash ? (neighbors?.next?.id ?? null) : null;
  useEffect(() => {
    const TAB_MAP: Record<string, ViewerTab> = {
      '1': 'content',
      '2': 'metadata',
      '3': 'access-log',
      '4': 'history',
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // A focused widget already claimed the key — a focused Mermaid diagram
      // uses `f` for its own fullscreen toggle and must not pin the stash too.
      if (e.defaultPrevented) return;
      // Modal overlays (search, shortcuts help, mermaid fullscreen, a
      // maximized file) all render role="dialog" — don't switch tabs behind
      // an open modal. A role="dialog" in rendered Markdown does not count.
      if (containsAppModal(document, '[role="dialog"]')) return;
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const isEditing =
        tag === 'input' || tag === 'textarea' || (e.target as HTMLElement)?.isContentEditable;
      if (isEditing) return;
      // Same state as the star next to the title — so a stash can be pinned
      // while reading it without reaching for the mouse.
      if (e.key === 'f') {
        e.preventDefault();
        onToggleFavorite(stashId);
        return;
      }
      // Same keys as the list-reading convention elsewhere (j = down/next,
      // k = up/previous). At either end of the list the key does nothing.
      const stepTo = e.key === 'j' ? nextId : e.key === 'k' ? previousId : null;
      if (stepTo && onOpenStash) {
        e.preventDefault();
        onOpenStash(stepTo);
        return;
      }
      const tab = TAB_MAP[e.key];
      if (tab) {
        e.preventDefault();
        switchTab(tab);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [switchTab, onToggleFavorite, stashId, previousId, nextId, onOpenStash]);

  /** Toggle a file's collapsed state in the content tab. */
  const toggleFileCollapsed = useCallback((fileId: string) => {
    setCollapsedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  }, []);

  // True when every file is collapsed — drives the master toggle's
  // collapse-all vs expand-all behavior and its label/icon.
  const allFilesCollapsed = stash.files.length > 0 && collapsedFiles.size === stash.files.length;

  /** Collapse every file, or — when all are already collapsed — expand them all. */
  const toggleAllFilesCollapsed = useCallback(() => {
    setCollapsedFiles((prev) =>
      prev.size === stash.files.length ? new Set() : new Set(stash.files.map((f) => f.id)),
    );
  }, [stash.files]);

  /**
   * Clicking the header bar surface toggles collapse. Clicks on the filename
   * (kept selectable), the action buttons, or the actions area keep their own
   * behavior — only the "empty" header surface acts as the toggle target.
   * The chevron is a real <button> (keyboard accessible) whose own onClick
   * toggles; its bubbled click is skipped here via the `button` selector.
   */
  const handleFileHeaderClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, fileId: string) => {
      // A maximized file's header is the dialog's title bar, not a toggle.
      if (fileId === maximizedFileId) return;
      if ((e.target as Element).closest('button, .file-name, .file-actions')) return;
      toggleFileCollapsed(fileId);
    },
    [toggleFileCollapsed, maximizedFileId],
  );

  // The component instance is reused across stash switches (no remount), so
  // per-stash state is reset explicitly (the collapse state in the effect
  // after this one). Also reset the scroll
  // container — otherwise navigating from deep inside a long stash leaves
  // the reader mid-page in the next one.
  useEffect(() => {
    // Disarm a pending delete confirmation — the armed "Confirm Delete?"
    // button would otherwise survive the switch and delete the NEW stash.
    setShowDeleteConfirm(false);
    if (deleteTimerRef.current) {
      clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    // Drop the previous stash's access log so the Access Log tab doesn't
    // flash stale entries (its fetch effect only runs while the tab is
    // active).
    setAccessLog([]);
    setLogError(false);
    // A source chip belongs to the stash it was picked for; leaving it armed
    // would open the next stash's log pre-filtered, with rows silently hidden.
    setLogSource('all');
    // A widened log window belongs to the stash it was widened for — carrying
    // it over would make the next stash fetch up to 1000 entries unasked.
    setLogLimit(ACCESS_LOG_PAGE_SIZE);
    setLogLoadedLimit(ACCESS_LOG_PAGE_SIZE);
    document.querySelector('.main-content')?.scrollTo(0, 0);
  }, [stash.id]);

  // Collapse state is per stash: another stash starts from the auto-collapse
  // setting (re-read here, so a change in Settings applies to the next stash
  // opened). A new `files` array for the SAME stash — a restore, a refresh
  // after another client's update — keeps the user's collapse choices; the
  // refs tell the two apart. Every update re-inserts the file rows under new
  // ids, so the choices are carried over by filename, not by id.
  useEffect(() => {
    const prevFiles = collapseFilesRef.current;
    collapseFilesRef.current = stash.files;
    const threshold = getAutoCollapseLines();
    if (collapseStashIdRef.current !== stash.id) {
      collapseStashIdRef.current = stash.id;
      setCollapsedFiles(autoCollapsedFileIds(stash.files, threshold));
      return;
    }
    if (prevFiles === stash.files) return;
    setCollapsedFiles((prev) => carryCollapsedFileIds(prev, prevFiles, stash.files, threshold));
  }, [stash.id, stash.files]);

  const scrollToId = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>, id: string, fileIndex: number) => {
      e.preventDefault();
      const el = document.getElementById(id);
      if (el) {
        el.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
        return;
      }
      // Heading targets live inside file content, so they are missing from
      // the DOM while their file is collapsed. Expand the owning file and
      // finish the scroll after the re-render (effect below). The caller
      // names the file: a lone markdown file's heading ids carry no prefix
      // to read it back from.
      const file = stash.files[fileIndex];
      if (!file) return;
      pendingScrollIdRef.current = id;
      setCollapsedFiles((prev) => {
        const next = new Set(prev);
        next.delete(file.id);
        return next;
      });
    },
    [stash.files],
  );

  /**
   * Jump to a file from the quick-jump bar. A collapsed file is expanded
   * first and the scroll is finished after the re-render (the same hand-off
   * the TOC links use, via `pendingScrollIdRef`); an already-expanded file is
   * scrolled to directly, because no re-render would follow to run the effect.
   */
  const jumpToFile = useCallback(
    (fileIndex: number) => {
      const file = stash.files[fileIndex];
      if (!file) return;
      const anchorId = `stash-file-${fileIndex}`;
      if (collapsedFiles.has(file.id)) {
        pendingScrollIdRef.current = anchorId;
        setCollapsedFiles((prev) => {
          const next = new Set(prev);
          next.delete(file.id);
          return next;
        });
        return;
      }
      document
        .getElementById(anchorId)
        ?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
    },
    [stash.files, collapsedFiles],
  );

  // Finish a TOC heading jump that required expanding a collapsed file first.
  useEffect(() => {
    if (!pendingScrollIdRef.current) return;
    const el = document.getElementById(pendingScrollIdRef.current);
    pendingScrollIdRef.current = null;
    el?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
  }, [collapsedFiles]);

  useEffect(() => {
    if (activeTab !== 'access-log') return;
    let cancelled = false;
    setLogLoading(true);
    setLogError(false);
    api
      .getAccessLog(stash.id, logLimit)
      .then((log) => {
        if (!cancelled) {
          setAccessLog(log);
          setLogLoadedLimit(logLimit);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAccessLog([]);
          setLogError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, stash.id, logReloadKey, logLimit]);

  // Per-source counts for the filter chips, and the rows the chosen chip
  // leaves on screen. Derived from the loaded page, so "Show more" and
  // "Refresh" both feed straight back into the counts.
  const logSourceCounts = useMemo(() => countBySource(accessLog), [accessLog]);
  const showLogSourceFilter = hasMixedSources(logSourceCounts);
  const visibleLog = useMemo(
    // With the chip row hidden (a single-source log) the filter must not be
    // able to hide anything, even if a stale chip survived a refresh.
    () => (showLogSourceFilter ? filterBySource(accessLog, logSource) : accessLog),
    [accessLog, logSource, showLogSourceFilter],
  );

  // Cleanup delete confirmation timer on unmount
  useEffect(() => {
    return () => {
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
    };
  }, []);

  // Render inline Mermaid placeholders inside the rendered markdown.
  //
  // `hydrateMermaidPlaceholders` walks the freshly-committed DOM and fills each
  // `.mermaid-placeholder` with its SVG. It is idempotent (claims each node
  // synchronously) and its writes are NOT tied to this effect's lifecycle, so a
  // re-render during page boot cannot orphan an in-flight render — the bug that
  // left diagrams blank on a full page load / F5 (#286). See mermaid-hydrate.ts.
  useEffect(() => {
    if (activeTab !== 'content') return;
    const root = filesContainerRef.current;
    if (!root) return;
    // No-op when nothing is rendered — there are no placeholders to claim.
    hydrateMermaidPlaceholders(root);
    // `collapsedFiles` is a dep because re-expanding a collapsed markdown file
    // mounts pristine placeholders that need a hydration pass; `renderOverrides`
    // because switching a single file to preview mounts them too;
    // `maximizedFileId` because maximizing a collapsed file mounts its content.
  }, [renderedContent, renderOverrides, activeTab, collapsedFiles, maximizedFileId]);

  const copyAllFiles = () => {
    copyAllClipboard.copy(buildAllFilesText(stash.files));
  };

  /**
   * Save every file of the stash as one text file. Downloading a multi-file
   * stash meant one click per file (and browsers throttle a burst of them), so
   * the bundle "Copy All" already builds is offered on disk too — same format,
   * one download.
   */
  const downloadAllFiles = () => {
    // Base64 files appear as a one-line placeholder (see `buildAllFilesText`).
    downloadTextFile(bundleFilename(stash), buildAllFilesText(stash.files));
  };

  /**
   * Copy a shareable deep-link to this stash. Uses the live page origin so the
   * copied URL works in whatever context the app is served from (dev, custom
   * port, reverse-proxied host). Runs only in the browser (click handler), so
   * `window` is always available here.
   */
  const copyStashLink = () => {
    linkClipboard.copy(buildStashUrl(window.location.origin, stash.id));
  };

  const handleDelete = () => {
    if (showDeleteConfirm) {
      if (Date.now() - deleteArmedAtRef.current < 300) return;
      onDelete(stash.id);
    } else {
      deleteArmedAtRef.current = Date.now();
      setShowDeleteConfirm(true);
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = setTimeout(
        () => setShowDeleteConfirm(false),
        DELETE_CONFIRM_TIMEOUT_MS,
      );
    }
  };

  const title = stash.name || stash.files[0]?.filename || 'Untitled';

  // Memoize the rendered description markdown — DOMParser sanitization runs
  // on every call, so cache by description content for consistency with
  // StashCard. (Stash content may render long markdown.)
  const descriptionHtml = useMemo(
    () =>
      stash.description
        ? renderDescriptionMarkdown(stash.description, { codeCopyButtons: true })
        : '',
    [stash.description],
  );

  // Total content size (UTF-8 bytes) across all files. The list/card view
  // already shows this via `total_size`, but the full Stash payload carries
  // only file content, so recompute it here for the Details table.
  const totalBytes = useMemo(
    () => stash.files.reduce((sum, f) => sum + fileDataSize(f), 0),
    [stash.files],
  );

  /**
   * "curl" button for one REST endpoint: copies a ready-to-run call (absolute
   * URL + token header) instead of the bare relative path next to it, which
   * still needed the origin and the auth header typed around it.
   */
  const renderCurlButton = (key: string, path: string, target: string) => (
    <button
      type="button"
      className="btn btn-sm btn-ghost"
      onClick={() => apiClipboard.copy(key, buildCurlCommand(window.location.origin, path))}
      title={
        apiClipboard.isCopied(key)
          ? 'Copied!'
          : apiClipboard.isFailed(key)
            ? 'Copy failed'
            : `Copy a curl command for ${target} — replace YOUR_TOKEN with an API token that has the read scope`
      }
    >
      {apiClipboard.isCopied(key) ? 'Copied' : apiClipboard.isFailed(key) ? 'Failed' : 'curl'}
      {/* Every row's button reads "curl"; the hidden suffix names the row
          while the visible text stays at the start of the name (WCAG 2.5.3),
          as on the file Copy buttons. */}{' '}
      <span className="sr-only">command for {target}</span>
    </button>
  );

  return (
    <div className="stash-viewer">
      {/*
        This view has no <h1> above it in the tree (App.tsx renders no
        app-level heading), so the visible ".viewer-title" <h2> below was the
        highest heading on the page — a missing top-level landmark for
        assistive tech. A visually-hidden <h1> restores the hierarchy
        (h1 -> h2 -> h3) without changing the visible heading or its
        tag-selector CSS.
      */}
      <h1 className="sr-only">{title}</h1>
      {/* Screen-reader announcement for copy status */}
      <div className="sr-only" aria-live="polite">
        {copyAllClipboard.status === 'copied' && 'All files copied to clipboard'}
        {copyAllClipboard.status === 'failed' && 'Copy failed'}
        {titleClipboard.status === 'copied' && 'Stash name copied to clipboard'}
        {titleClipboard.status === 'failed' && 'Copy failed'}
        {linkClipboard.status === 'copied' && 'Stash link copied to clipboard'}
        {linkClipboard.status === 'failed' && 'Copy failed'}
        {/* Name the file: with several rows of identical "Copy" buttons, a
            bare "File copied" does not say which one landed. */}
        {fileClipboard.copiedKey &&
          (fileLabel(fileClipboard.copiedKey)
            ? `${fileLabel(fileClipboard.copiedKey)} copied to clipboard`
            : 'File copied to clipboard')}
        {fileClipboard.failedKey &&
          (fileLabel(fileClipboard.failedKey)
            ? `Copying ${fileLabel(fileClipboard.failedKey)} failed`
            : 'Copy failed')}
        {apiClipboard.copiedKey &&
          (apiClipboard.copiedKey.startsWith('curl-')
            ? 'curl command copied to clipboard'
            : 'API endpoint copied to clipboard')}
        {apiClipboard.failedKey && 'Copy failed'}
        {descriptionCodeCopy.announcement}
      </div>

      <div className="viewer-header">
        <button className="btn btn-ghost" onClick={onBack} title="Go back to dashboard">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M7.78 12.53a.75.75 0 0 1-1.06 0L2.47 8.28a.75.75 0 0 1 0-1.06l4.25-4.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042L4.81 7h7.44a.75.75 0 0 1 0 1.5H4.81l2.97 2.97a.75.75 0 0 1 0 1.06Z" />
          </svg>
          Back
        </button>
        {/* Step through the list without going back to it. Hidden when the
            stash is not in the loaded list (deep link, quick search, filtered
            out) — there is no position to step from. */}
        {onOpenStash && neighbors && (neighbors.previous || neighbors.next) && (
          <div className="viewer-stash-nav" role="group" aria-label="Step through the stash list">
            <button
              type="button"
              className="btn btn-ghost btn-sm viewer-stash-nav-btn"
              onClick={() => neighbors.previous && onOpenStash(neighbors.previous.id)}
              disabled={!neighbors.previous}
              title={
                neighbors.previous
                  ? `Previous stash: ${neighbors.previous.title} (key: k)`
                  : 'Already the first stash in the list'
              }
              aria-label={
                neighbors.previous
                  ? `Previous stash: ${neighbors.previous.title}`
                  : 'Previous stash'
              }
            >
              <svg
                aria-hidden="true"
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="currentColor"
              >
                <path d="M3.22 10.53a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 1 1-1.06 1.06L8 6.81l-3.72 3.72a.75.75 0 0 1-1.06 0Z" />
              </svg>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm viewer-stash-nav-btn"
              onClick={() => neighbors.next && onOpenStash(neighbors.next.id)}
              disabled={!neighbors.next}
              title={
                neighbors.next
                  ? `Next stash: ${neighbors.next.title} (key: j)`
                  : 'Already the last stash in the list'
              }
              aria-label={neighbors.next ? `Next stash: ${neighbors.next.title}` : 'Next stash'}
            >
              <svg
                aria-hidden="true"
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="currentColor"
              >
                <path d="M12.78 5.47a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L3.22 6.53a.75.75 0 0 1 1.06-1.06L8 9.19l3.72-3.72a.75.75 0 0 1 1.06 0Z" />
              </svg>
            </button>
          </div>
        )}
        <h2 className="viewer-title">
          {title}
          {stash.archived && <span className="viewer-archived-badge">Archived</span>}
          <button
            type="button"
            className="viewer-title-copy-btn"
            onClick={() => titleClipboard.copy(title)}
            title={
              titleClipboard.copied
                ? 'Copied!'
                : titleClipboard.status === 'failed'
                  ? 'Copy failed'
                  : 'Copy stash name to clipboard'
            }
            aria-label="Copy stash name to clipboard"
          >
            <CopyButtonContent
              copied={titleClipboard.copied}
              failed={titleClipboard.status === 'failed'}
              size={12}
              labelCopy=""
              labelCopied=""
              labelFailed=""
            />
          </button>
          {/* Mirrors the dashboard card's star: same state, same wording, so
              a stash can be pinned while it is being read. */}
          <button
            type="button"
            className={`stash-card-favorite-btn viewer-favorite-btn${isFavorite ? ' is-favorite' : ''}`}
            onClick={() => onToggleFavorite(stash.id)}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? `Unpin "${title}" from top` : `Pin "${title}" to top`}
            title={isFavorite ? 'Unpin from top (key: f)' : 'Pin to top (key: f)'}
            data-testid="viewer-favorite-toggle"
          >
            <StarIcon filled={isFavorite} />
          </button>
        </h2>
        <div className="viewer-actions">
          <button
            className="btn btn-secondary"
            onClick={copyStashLink}
            title={
              linkClipboard.copied
                ? 'Link copied!'
                : linkClipboard.status === 'failed'
                  ? 'Copy failed'
                  : 'Copy a shareable link to this stash'
            }
            aria-label="Copy a shareable link to this stash"
          >
            <CopyButtonContent
              copied={linkClipboard.copied}
              failed={linkClipboard.status === 'failed'}
              size={14}
              labelCopy="Copy Link"
              labelCopied="Link copied"
            />
          </button>
          <button
            className="btn btn-secondary"
            onClick={copyAllFiles}
            title={
              copyAllClipboard.copied
                ? 'Copied!'
                : copyAllClipboard.status === 'failed'
                  ? 'Copy failed'
                  : 'Copy all file contents to clipboard'
            }
          >
            <CopyButtonContent
              copied={copyAllClipboard.copied}
              failed={copyAllClipboard.status === 'failed'}
              size={14}
              labelCopy="Copy All"
            />
          </button>
          <button className="btn btn-secondary" onClick={onEdit} title="Edit this stash">
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <path d="M11.013 1.427a1.75 1.75 0 0 1 2.474 0l1.086 1.086a1.75 1.75 0 0 1 0 2.474l-8.61 8.61c-.21.21-.47.364-.756.445l-3.251.93a.75.75 0 0 1-.927-.928l.929-3.25c.081-.286.235-.547.445-.758ZM11.189 4l1.811 1.811 1.72-1.72a.25.25 0 0 0 0-.354l-1.086-1.086a.25.25 0 0 0-.354 0Zm.528 3.283L9.906 5.472l-6.1 6.1a.25.25 0 0 0-.063.108l-.558 1.953 1.953-.558a.249.249 0 0 0 .108-.063Z" />
            </svg>
            Edit
          </button>
          <button
            className="btn btn-secondary"
            onClick={onDuplicate}
            title="Duplicate this stash — opens a new stash pre-filled with its content"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z" />
              <path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z" />
            </svg>
            Duplicate
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => onArchive(stash.id, !stash.archived)}
            title={
              stash.archived
                ? 'Unarchive this stash — restore to active stashes'
                : 'Archive this stash — hide from default listings'
            }
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <path d="M1.75 3h12.5a.75.75 0 0 1 .75.75v1.5a.75.75 0 0 1-.75.75H1.75A.75.75 0 0 1 1 5.25v-1.5A.75.75 0 0 1 1.75 3ZM2 7.5h12v5.75a.75.75 0 0 1-.75.75H2.75a.75.75 0 0 1-.75-.75Zm4.25 1.5a.75.75 0 0 0 0 1.5h3.5a.75.75 0 0 0 0-1.5Z" />
            </svg>
            {stash.archived ? 'Unarchive' : 'Archive'}
          </button>
          <button
            className={`btn ${showDeleteConfirm ? 'btn-danger btn-confirm-timeout' : 'btn-ghost'}`}
            onClick={handleDelete}
            title={
              showDeleteConfirm
                ? 'Click again to permanently delete this stash'
                : 'Delete this stash'
            }
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <path d="M11 1.75V3h2.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H5V1.75C5 .784 5.784 0 6.75 0h2.5C10.216 0 11 .784 11 1.75ZM4.496 6.675l.66 6.6a.25.25 0 0 0 .249.225h5.19a.25.25 0 0 0 .249-.225l.66-6.6a.75.75 0 0 1 1.492.149l-.66 6.6A1.748 1.748 0 0 1 10.595 15h-5.19a1.75 1.75 0 0 1-1.741-1.575l-.66-6.6a.75.75 0 1 1 1.492-.15ZM6.5 1.75V3h3V1.75a.25.25 0 0 0-.25-.25h-2.5a.25.25 0 0 0-.25.25Z" />
            </svg>
            {showDeleteConfirm ? 'Confirm Delete?' : 'Delete'}
          </button>
        </div>
      </div>

      <StashBackupControls stash={stash} onStashUpdated={onStashUpdated} />

      {stash.description && (
        <div
          className="viewer-description markdown-description"
          onClick={descriptionCodeCopy.handleClick}
          dangerouslySetInnerHTML={{ __html: descriptionHtml }}
        />
      )}

      {(stash.tags.length > 0 || Object.keys(stash.metadata).length > 0) && (
        <div className="viewer-meta-bar">
          {/* Same interaction contract as the tag chips on StashCard: click (or
              Enter/Space) filters the dashboard by the tag. */}
          {stash.tags.map((tag) => (
            <span
              key={tag}
              className="stash-tag"
              onClick={() => onFilterTag(tag)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onFilterTag(tag);
                }
              }}
              role="button"
              tabIndex={0}
              aria-label={`Filter by tag: ${tag}`}
              title={`Filter by tag: ${tag}`}
            >
              {tag}
            </span>
          ))}
          {Object.keys(stash.metadata).length > 0 && (
            <span className="meta-indicator" title="This stash has AI metadata attached">
              <svg
                aria-hidden="true"
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="currentColor"
                style={{ marginRight: 4, verticalAlign: -1 }}
              >
                <path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.92 6.085h.001a.749.749 0 1 1-1.342-.67c.169-.339.516-.552.974-.552.97 0 1.447.67 1.447 1.181 0 .43-.245.756-.462.97l-.044.042c-.21.196-.383.375-.383.632v.22a.75.75 0 0 1-1.5 0v-.22c0-.67.406-1.05.634-1.26l.044-.043c.16-.147.228-.228.228-.356 0-.098-.06-.233-.447-.233-.218 0-.316.1-.361.183ZM8 10.5a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z" />
              </svg>
              Has metadata
            </span>
          )}
        </div>
      )}

      {/* The tablist holds ONLY `role="tab"` children — "Analyze" is a plain
          action button and sits outside it (an element with a non-tab role is
          an invalid tablist child and AT may skip or mis-count the tabs). It
          stays a sibling inside the same flex row so the bar looks unchanged. */}
      <div className="viewer-tabs">
        {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus --
            roving tabindex per the ARIA APG: focus lives on the tabs (each
            carries tabIndex 0/-1 below), and the tablist container must NOT
            be a tab stop of its own. The rule only sees the keydown handler
            on an unfocusable container. */}
        <div
          className="viewer-tablist"
          role="tablist"
          aria-label="Stash view tabs"
          onKeyDown={handleTablistKeyDown}
        >
          <button
            type="button"
            id="viewer-tab-content"
            role="tab"
            aria-selected={activeTab === 'content'}
            aria-controls="viewer-panel-content"
            tabIndex={activeTab === 'content' ? 0 : -1}
            className={`tab ${activeTab === 'content' ? 'active' : ''}`}
            onClick={() => switchTab('content')}
            title="View file contents (key: 1)"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="currentColor"
              style={{ marginRight: 6, verticalAlign: -2 }}
              aria-hidden="true"
            >
              <path d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16h-9.5A1.75 1.75 0 0 1 2 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 0 0 .25-.25V6h-2.75A1.75 1.75 0 0 1 9 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z" />
            </svg>
            Content
            <kbd className="tab-kbd">1</kbd>
          </button>
          <button
            type="button"
            id="viewer-tab-metadata"
            role="tab"
            aria-selected={activeTab === 'metadata'}
            aria-controls="viewer-panel-metadata"
            tabIndex={activeTab === 'metadata' ? 0 : -1}
            className={`tab ${activeTab === 'metadata' ? 'active' : ''}`}
            onClick={() => switchTab('metadata')}
            title="View stash details, metadata, and API endpoints (key: 2)"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="currentColor"
              style={{ marginRight: 6, verticalAlign: -2 }}
              aria-hidden="true"
            >
              <path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.92 6.085h.001a.749.749 0 1 1-1.342-.67c.169-.339.516-.552.974-.552.97 0 1.447.67 1.447 1.181 0 .43-.245.756-.462.97l-.044.042c-.21.196-.383.375-.383.632v.22a.75.75 0 0 1-1.5 0v-.22c0-.67.406-1.05.634-1.26l.044-.043c.16-.147.228-.228.228-.356 0-.098-.06-.233-.447-.233-.218 0-.316.1-.361.183ZM8 10.5a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z" />
            </svg>
            Details & API
            <kbd className="tab-kbd">2</kbd>
          </button>
          <button
            type="button"
            id="viewer-tab-access-log"
            role="tab"
            aria-selected={activeTab === 'access-log'}
            aria-controls="viewer-panel-access-log"
            tabIndex={activeTab === 'access-log' ? 0 : -1}
            className={`tab ${activeTab === 'access-log' ? 'active' : ''}`}
            onClick={() => switchTab('access-log')}
            title="View when and how this stash was accessed (API, MCP, UI) (key: 3)"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="currentColor"
              style={{ marginRight: 6, verticalAlign: -2 }}
              aria-hidden="true"
            >
              <path d="M1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0ZM8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0Zm.5 4.75a.75.75 0 0 0-1.5 0v3.5a.75.75 0 0 0 .37.65l2.5 1.5a.75.75 0 1 0 .77-1.29L8.5 7.94Z" />
            </svg>
            Access Log
            <kbd className="tab-kbd">3</kbd>
          </button>
          <button
            type="button"
            id="viewer-tab-history"
            role="tab"
            aria-selected={activeTab === 'history'}
            aria-controls="viewer-panel-history"
            tabIndex={activeTab === 'history' ? 0 : -1}
            className={`tab ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => switchTab('history')}
            title="View version history and compare changes (key: 4)"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="currentColor"
              style={{ marginRight: 6, verticalAlign: -2 }}
              aria-hidden="true"
            >
              <path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z" />
            </svg>
            History
            <span className="version-count-badge">v{stash.version}</span>
            <kbd className="tab-kbd">4</kbd>
          </button>
        </div>
        <button
          className="tab tab-analyze"
          onClick={() => onAnalyzeStash(stash.id)}
          title="Analyze connections in the stash graph"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="currentColor"
            style={{ marginRight: 6, verticalAlign: -2 }}
            aria-hidden="true"
          >
            <path d="M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2Zm0 1.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z" />
          </svg>
          Analyze
        </button>
      </div>

      {activeTab === 'content' && tocEntries.length > 0 && anyMarkdownRendered && (
        <div className="viewer-toc">
          <button
            className="viewer-toc-toggle"
            onClick={() =>
              setTocExpanded((prev) => {
                const next = !prev;
                setTocPreference(next);
                return next;
              })
            }
            aria-expanded={tocExpanded}
            aria-controls="viewer-toc-nav"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M2 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm3.75-1.5a.75.75 0 0 0 0 1.5h8.5a.75.75 0 0 0 0-1.5Zm0 5a.75.75 0 0 0 0 1.5h8.5a.75.75 0 0 0 0-1.5Zm0 5a.75.75 0 0 0 0 1.5h8.5a.75.75 0 0 0 0-1.5ZM3 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm-1 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" />
            </svg>
            Table of Contents
            <svg
              aria-hidden="true"
              width="12"
              height="12"
              viewBox="0 0 16 16"
              fill="currentColor"
              className={`toc-chevron ${tocExpanded ? 'expanded' : ''}`}
            >
              <path d="M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z" />
            </svg>
          </button>
          {tocExpanded && (
            <nav id="viewer-toc-nav" className="viewer-toc-nav" aria-label="Table of contents">
              {tocEntries.map((entry) => (
                <div key={entry.fileIndex} className="toc-file-group">
                  <a
                    className="toc-file-link"
                    href={`#stash-file-${entry.fileIndex}`}
                    onClick={(e) => scrollToId(e, `stash-file-${entry.fileIndex}`, entry.fileIndex)}
                  >
                    <svg
                      aria-hidden="true"
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="currentColor"
                    >
                      <path d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16h-9.5A1.75 1.75 0 0 1 2 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 0 0 .25-.25V6h-2.75A1.75 1.75 0 0 1 9 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z" />
                    </svg>
                    {entry.filename}
                  </a>
                  {entry.headings.length > 0 && (
                    <ul className="toc-headings">
                      {entry.headings.map((h) => (
                        <li key={h.id} className={`toc-heading toc-h${h.depth}`}>
                          <a
                            href={`#${h.id}`}
                            onClick={(e) => scrollToId(e, h.id, entry.fileIndex)}
                          >
                            {h.text}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </nav>
          )}
        </div>
      )}

      {/* Each tab's content is a real `tabpanel` owned by its tab button, so
          assistive tech announces which panel it landed in and can jump
          between tab and panel. `tabIndex={0}` keeps the panel itself
          reachable — the Access Log panel in particular is a scrollable region
          with no focusable child of its own. */}
      {activeTab === 'content' && (
        <div
          className="viewer-files"
          ref={filesContainerRef}
          role="tabpanel"
          id="viewer-panel-content"
          aria-labelledby="viewer-tab-content"
          tabIndex={0}
        >
          {stash.files.length > 1 && (
            <div className="viewer-files-toolbar">
              {/* Quick-jump bar. A multi-file stash renders every file one
                  below the other, so reaching file 9 of 12 meant scrolling
                  past everything before it — and "Collapse all" only traded
                  that for a wall of headers. The chips jump straight to a
                  file and expand it when it is collapsed. The multi-file TOC
                  above is markdown-only and lists headings; this covers every
                  file type and is always the same length as the file list. */}
              <nav className="viewer-file-jump" aria-label="Jump to file">
                {stash.files.map((file, fileIndex) => (
                  <button
                    key={file.id}
                    type="button"
                    className="viewer-file-jump-chip"
                    onClick={() => jumpToFile(fileIndex)}
                    title={`Jump to ${file.filename}`}
                  >
                    {file.filename}
                  </button>
                ))}
              </nav>
              {/* Saving a multi-file stash meant one Download click per file,
                  and browsers throttle a burst of them. One file, same bundle
                  the "Copy All" button puts on the clipboard. */}
              <button
                type="button"
                className="btn btn-sm btn-ghost viewer-files-download-all"
                onClick={downloadAllFiles}
                title={`Download all ${stash.files.length} files as one text file (${bundleFilename(stash)})`}
                aria-label={`Download all ${stash.files.length} files as one text file`}
              >
                <DownloadIcon size={12} />
                Download all
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost viewer-files-collapse-all"
                onClick={toggleAllFilesCollapsed}
                aria-expanded={!allFilesCollapsed}
                title={allFilesCollapsed ? 'Expand all files' : 'Collapse all files'}
                aria-label={allFilesCollapsed ? 'Expand all files' : 'Collapse all files'}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  className={`file-collapse-chevron ${allFilesCollapsed ? '' : 'expanded'}`}
                  aria-hidden="true"
                >
                  <path d="M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z" />
                </svg>
                {allFilesCollapsed ? 'Expand all' : 'Collapse all'}
              </button>
            </div>
          )}
          {stash.files.map((file, fileIndex) => {
            const lang = resolvedLanguages.get(file.id) || 'text';
            // An attachment shows a file card: no preview, wrap, line
            // numbers or maximize; Copy only while its content is text.
            const attachment = isAttachmentFile(file);
            const binary = isBinaryFile(file);
            const renderable = !attachment && isRenderableLanguage(lang);
            const showRendered =
              renderable && (renderOverrides[file.id] ?? renderDefaultRef.current);
            const langLabel = attachment
              ? ''
              : file.language || (lang !== 'text' ? `auto:${getLanguageDisplayName(lang)}` : '');

            const collapsed = collapsedFiles.has(file.id);
            // Maximizing is a view over the same box (no remount, no portal),
            // so a collapsed file shows its content while maximized without
            // losing its collapsed state.
            const maximized = !attachment && file.id === maximizedFileId;
            const showContent = !collapsed || maximized;
            // Raw code and rendered Markdown scroll as one with the maximized
            // box, which holds focus on open — so PageDown / arrows / Space
            // work without a click. The HTML preview and the Mermaid viewer
            // keep filling the box instead.
            const maximizedScroll =
              maximized && !(showRendered && (lang === 'mermaid' || lang === 'markup'));

            return (
              <div
                key={file.id}
                id={`stash-file-${fileIndex}`}
                ref={maximized ? maximizedRef : undefined}
                className={`viewer-file${showContent ? '' : ' viewer-file-collapsed'}${maximized ? ' viewer-file-maximized' : ''}${maximizedScroll ? ' viewer-file-maximized-scroll' : ''}`}
                role={maximized ? 'dialog' : undefined}
                aria-modal={maximized ? true : undefined}
                aria-label={maximized ? `${file.filename} (maximized)` : undefined}
                tabIndex={maximized ? -1 : undefined}
              >
                <div
                  className={`file-header${maximized ? '' : ' file-header-collapsible'}`}
                  onClick={(e) => handleFileHeaderClick(e, file.id)}
                >
                  <div className="file-title">
                    {!maximized && (
                      <button
                        className="btn btn-sm btn-ghost file-collapse-toggle"
                        onClick={() => toggleFileCollapsed(file.id)}
                        aria-expanded={!collapsed}
                        title={collapsed ? `Expand ${file.filename}` : `Collapse ${file.filename}`}
                        aria-label={
                          collapsed ? `Expand ${file.filename}` : `Collapse ${file.filename}`
                        }
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 16 16"
                          fill="currentColor"
                          className={`file-collapse-chevron ${collapsed ? '' : 'expanded'}`}
                          aria-hidden="true"
                        >
                          <path d="M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z" />
                        </svg>
                      </button>
                    )}
                    <span className="file-name" title={file.filename}>
                      {file.filename}
                    </span>
                    <FileUpdatedAt updatedAt={file.updated_at} />
                  </div>
                  <div className="file-actions">
                    {langLabel && (
                      <span className="lang-tag" title={`Language: ${langLabel}`}>
                        {langLabel}
                      </span>
                    )}
                    {renderable && (
                      <button
                        className={`btn btn-sm btn-ghost render-toggle ${showRendered ? 'render-active' : ''}`}
                        onClick={() => toggleRenderPreview(file.id, !showRendered)}
                        aria-pressed={showRendered}
                        title={showRendered ? 'Show raw source code' : 'Show rendered preview'}
                        aria-label={showRendered ? 'Show raw source code' : 'Show rendered preview'}
                      >
                        <svg
                          aria-hidden="true"
                          width="12"
                          height="12"
                          viewBox="0 0 16 16"
                          fill="currentColor"
                        >
                          <path d="M8 2c1.981 0 3.671.992 4.933 2.078 1.27 1.091 2.187 2.345 2.637 3.023a1.62 1.62 0 0 1 0 1.798c-.45.678-1.367 1.932-2.637 3.023C11.67 13.008 9.981 14 8 14c-1.981 0-3.671-.992-4.933-2.078C1.797 10.831.88 9.577.43 8.9a1.619 1.619 0 0 1 0-1.798c.45-.678 1.367-1.932 2.637-3.023C4.33 2.992 6.019 2 8 2ZM1.679 7.932a.12.12 0 0 0 0 .136c.411.622 1.241 1.75 2.366 2.717C5.176 11.758 6.527 12.5 8 12.5c1.473 0 2.825-.742 3.955-1.715 1.124-.967 1.954-2.096 2.366-2.717a.12.12 0 0 0 0-.136c-.412-.621-1.242-1.75-2.366-2.717C10.824 4.242 9.473 3.5 8 3.5c-1.473 0-2.825.742-3.955 1.715-1.124.967-1.954 2.096-2.366 2.717ZM8 10a2 2 0 1 1-.001-3.999A2 2 0 0 1 8 10Z" />
                        </svg>
                        {showRendered ? 'Raw' : 'Preview'}
                      </button>
                    )}
                    {!showRendered && !attachment && (
                      <button
                        className={`btn btn-sm btn-ghost wrap-toggle ${wrapLines ? 'wrap-active' : ''}`}
                        onClick={toggleWrapLines}
                        aria-pressed={wrapLines}
                        title={
                          wrapLines
                            ? 'Stop wrapping — scroll long lines horizontally'
                            : 'Wrap long lines to fit the width'
                        }
                        aria-label={wrapLines ? 'Stop wrapping long lines' : 'Wrap long lines'}
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 16 16"
                          fill="currentColor"
                          aria-hidden="true"
                        >
                          <path d="M1.75 3.5a.75.75 0 0 1 0-1.5h12.5a.75.75 0 0 1 0 1.5H1.75Zm0 5a.75.75 0 0 1 0-1.5h9.5a2.75 2.75 0 0 1 0 5.5H8.56l.72.72a.75.75 0 1 1-1.06 1.06l-2-2a.75.75 0 0 1 0-1.06l2-2a.75.75 0 0 1 1.06 1.06l-.72.72h2.69a1.25 1.25 0 0 0 0-2.5h-9.5Zm0 5a.75.75 0 0 1 0-1.5h3.5a.75.75 0 0 1 0 1.5h-3.5Z" />
                        </svg>
                        Wrap
                      </button>
                    )}
                    {!showRendered && !attachment && (
                      <button
                        className={`btn btn-sm btn-ghost line-numbers-toggle ${lineNumbers ? 'line-numbers-active' : ''}`}
                        onClick={toggleLineNumbers}
                        aria-pressed={lineNumbers}
                        title={lineNumbers ? 'Hide line numbers' : 'Show line numbers'}
                        aria-label={lineNumbers ? 'Hide line numbers' : 'Show line numbers'}
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 16 16"
                          fill="currentColor"
                          aria-hidden="true"
                        >
                          <path d="M1 2.5h2.5V4H1Zm0 4.75h2.5v1.5H1ZM1 12h2.5v1.5H1Zm4.75-9.5h9.5V4h-9.5Zm0 4.75h9.5v1.5h-9.5Zm0 4.75h9.5v1.5h-9.5Z" />
                        </svg>
                        Lines
                      </button>
                    )}
                    {!binary && (
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => fileClipboard.copy(file.id, file.content)}
                        title={
                          fileClipboard.isCopied(file.id)
                            ? 'Copied!'
                            : fileClipboard.isFailed(file.id)
                              ? 'Copy failed'
                              : 'Copy file content to clipboard'
                        }
                      >
                        <CopyButtonContent
                          copied={fileClipboard.isCopied(file.id)}
                          failed={fileClipboard.isFailed(file.id)}
                        />
                        {/* Every row's button reads just "Copy", so the name
                          alone did not say which file it copies (its
                          Download neighbour names the file). A hidden suffix
                          rather than an aria-label keeps the visible text at
                          the start of the name in every state (WCAG 2.5.3). */}{' '}
                        <span className="sr-only">{file.filename || 'untitled file'}</span>
                      </button>
                    )}
                    {/* An expanded attachment carries Download on its card;
                        the header keeps it while the card is collapsed away. */}
                    {(!attachment || !showContent) && (
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => downloadStashFile(file)}
                        title={`Download ${file.filename}`}
                        aria-label={`Download ${file.filename}`}
                      >
                        <DownloadIcon />
                        Download
                      </button>
                    )}
                    {!attachment && (
                      <button
                        className={`btn btn-sm btn-ghost file-maximize-toggle${maximized ? ' maximize-active' : ''}`}
                        onClick={(e) => toggleMaximized(file.id, e.currentTarget)}
                        title={
                          maximized ? `Restore ${file.filename} (Esc)` : `Maximize ${file.filename}`
                        }
                        aria-label={
                          maximized ? `Restore ${file.filename}` : `Maximize ${file.filename}`
                        }
                      >
                        {maximized ? <ScreenNormalIcon /> : <ScreenFullIcon />}
                        {maximized ? 'Restore' : 'Maximize'}
                      </button>
                    )}
                  </div>
                </div>
                {/* Collapsed files skip content rendering entirely — that is
                    the point: large files drop out of the DOM so the page
                    stays fast to scroll. A maximized file always renders. */}
                {showContent &&
                  (attachment ? (
                    <AttachmentCard file={file} />
                  ) : showRendered && lang === 'mermaid' ? (
                    <div className="file-rendered file-mermaid">
                      <MermaidDiagram
                        code={file.content}
                        storageKey={`${stash.id}:${file.filename}`}
                      />
                    </div>
                  ) : showRendered && lang === 'markdown' ? (
                    <MarkdownBody html={renderedContent.get(file.id) || ''} />
                  ) : showRendered && lang === 'markup' ? (
                    <HtmlPreview
                      srcDoc={renderedContent.get(file.id) || ''}
                      title={`Preview of ${file.filename}`}
                      maximized={maximized}
                    />
                  ) : (
                    <pre
                      className={`file-content${wrapLines ? ' file-content-wrap' : ''}${
                        numberedContent ? ' file-content-numbered' : ''
                      }`}
                      style={
                        numberedContent
                          ? ({
                              '--line-gutter': `${numberedContent.get(file.id)?.digits ?? 1}ch`,
                            } as React.CSSProperties)
                          : undefined
                      }
                    >
                      <code
                        dangerouslySetInnerHTML={{
                          __html:
                            numberedContent?.get(file.id)?.html ??
                            highlightedContent.get(file.id) ??
                            '',
                        }}
                      />
                    </pre>
                  ))}
              </div>
            );
          })}
          {/* Behind the maximized file; a click on it restores the file. Its
              keyboard path is Escape and the Restore button. */}
          {maximizedFileId !== null && (
            <div className="viewer-file-backdrop" onClick={closeMaximized} aria-hidden="true" />
          )}
        </div>
      )}

      {activeTab === 'metadata' && (
        <div
          className="viewer-metadata"
          role="tabpanel"
          id="viewer-panel-metadata"
          aria-labelledby="viewer-tab-metadata"
          tabIndex={0}
        >
          <div className="metadata-section">
            <h3>Details</h3>
            <table className="metadata-table">
              <tbody>
                <tr>
                  <th scope="row">ID</th>
                  <td>
                    <span className="stash-id-cell">
                      <code>{stash.id}</code>
                      <button
                        className="btn btn-sm btn-ghost stash-id-copy-btn"
                        onClick={() => apiClipboard.copy('stash-id', stash.id)}
                        title={
                          apiClipboard.isCopied('stash-id')
                            ? 'Copied!'
                            : apiClipboard.isFailed('stash-id')
                              ? 'Copy failed'
                              : 'Copy stash ID to clipboard'
                        }
                        aria-label="Copy stash ID to clipboard"
                      >
                        <CopyButtonContent
                          copied={apiClipboard.isCopied('stash-id')}
                          failed={apiClipboard.isFailed('stash-id')}
                        />
                      </button>
                    </span>
                  </td>
                </tr>
                <tr>
                  <th scope="row">Files</th>
                  <td>{stash.files.length}</td>
                </tr>
                <tr>
                  <th scope="row">Size</th>
                  <td>{formatBytes(totalBytes)}</td>
                </tr>
                <tr>
                  <th scope="row">Created</th>
                  <td>{new Date(stash.created_at).toLocaleString()}</td>
                </tr>
                <tr>
                  <th scope="row">Updated</th>
                  <td>{new Date(stash.updated_at).toLocaleString()}</td>
                </tr>
                {stash.tags.length > 0 && (
                  <tr>
                    <th scope="row">Tags</th>
                    <td>{stash.tags.join(', ')}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {stash.description && (
            <div className="metadata-section">
              <h3>Description</h3>
              <div
                className="markdown-description"
                style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.6 }}
                onClick={descriptionCodeCopy.handleClick}
                dangerouslySetInnerHTML={{ __html: descriptionHtml }}
              />
            </div>
          )}

          {Object.keys(stash.metadata).length > 0 && (
            <div className="metadata-section">
              <div className="metadata-section-header">
                <h3>AI Metadata</h3>
                <button
                  className="btn btn-sm btn-ghost copy-btn-inline"
                  onClick={() =>
                    apiClipboard.copy('meta-all-json', JSON.stringify(stash.metadata, null, 2))
                  }
                  title={
                    apiClipboard.isCopied('meta-all-json')
                      ? 'Copied!'
                      : apiClipboard.isFailed('meta-all-json')
                        ? 'Copy failed'
                        : 'Copy all metadata as JSON'
                  }
                  aria-label="Copy all metadata as JSON"
                >
                  <CopyButtonContent
                    copied={apiClipboard.isCopied('meta-all-json')}
                    failed={apiClipboard.isFailed('meta-all-json')}
                    size={12}
                    labelCopy="Copy JSON"
                  />
                </button>
              </div>
              <table className="metadata-table">
                <tbody>
                  {Object.entries(stash.metadata).map(([key, value]) => {
                    const display = typeof value === 'string' ? value : JSON.stringify(value);
                    const copyKey = `meta-${key}`;
                    return (
                      <tr key={key}>
                        <th scope="row">{key}</th>
                        <td className="metadata-value-cell">
                          <code>{display}</code>
                          <button
                            className="btn btn-sm btn-ghost copy-btn-inline"
                            onClick={() => apiClipboard.copy(copyKey, display)}
                            title={`Copy value of "${key}"`}
                            aria-label={`Copy value of "${key}"`}
                          >
                            <CopyButtonContent
                              copied={apiClipboard.isCopied(copyKey)}
                              failed={apiClipboard.isFailed(copyKey)}
                            />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="metadata-section">
            <h3>API Access</h3>
            <div className="api-examples">
              <div className="api-example">
                <span className="api-label" title="HTTP GET request to retrieve this stash">
                  GET
                </span>
                <code>/api/stashes/{stash.id}</code>
                <button
                  className="btn btn-sm btn-ghost"
                  onClick={() => apiClipboard.copy(`get-${stash.id}`, `/api/stashes/${stash.id}`)}
                  title={
                    apiClipboard.isCopied(`get-${stash.id}`)
                      ? 'Copied!'
                      : apiClipboard.isFailed(`get-${stash.id}`)
                        ? 'Copy failed'
                        : 'Copy API endpoint'
                  }
                >
                  <CopyButtonContent
                    copied={apiClipboard.isCopied(`get-${stash.id}`)}
                    failed={apiClipboard.isFailed(`get-${stash.id}`)}
                  />
                </button>
                {renderCurlButton(`curl-get-${stash.id}`, `/api/stashes/${stash.id}`, 'this stash')}
                <ApiOpenLink
                  path={`/api/stashes/${stash.id}`}
                  label="Open API endpoint in a new tab"
                />
              </div>
              {stash.files.map((f) => (
                <div key={f.id} className="api-example">
                  <span className="api-label" title="HTTP GET request for raw file content">
                    RAW
                  </span>
                  <code>
                    /api/stashes/{stash.id}/files/{f.filename}/raw
                  </code>
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={() =>
                      // Encode the filename — the adjacent open-link already
                      // does, and an un-encoded copy breaks for filenames
                      // with spaces or special characters.
                      apiClipboard.copy(
                        `raw-${f.id}`,
                        `/api/stashes/${stash.id}/files/${encodeURIComponent(f.filename)}/raw`,
                      )
                    }
                    title={
                      apiClipboard.isCopied(`raw-${f.id}`)
                        ? 'Copied!'
                        : apiClipboard.isFailed(`raw-${f.id}`)
                          ? 'Copy failed'
                          : 'Copy raw file endpoint'
                    }
                  >
                    <CopyButtonContent
                      copied={apiClipboard.isCopied(`raw-${f.id}`)}
                      failed={apiClipboard.isFailed(`raw-${f.id}`)}
                    />
                  </button>
                  {renderCurlButton(
                    `curl-raw-${f.id}`,
                    `/api/stashes/${stash.id}/files/${encodeURIComponent(f.filename)}/raw`,
                    `raw ${f.filename}`,
                  )}
                  <ApiOpenLink
                    path={`/api/stashes/${stash.id}/files/${encodeURIComponent(f.filename)}/raw`}
                    label={`Open raw ${f.filename} in a new tab`}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'access-log' && (
        <div
          className="viewer-access-log"
          role="tabpanel"
          id="viewer-panel-access-log"
          aria-labelledby="viewer-tab-access-log"
          tabIndex={0}
        >
          <div className="access-log-header">
            <h3>
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="currentColor"
                style={{ marginRight: 8, verticalAlign: -2 }}
                aria-hidden="true"
              >
                <path d="M1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0ZM8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0Zm.5 4.75a.75.75 0 0 0-1.5 0v3.5a.75.75 0 0 0 .37.65l2.5 1.5a.75.75 0 1 0 .77-1.29L8.5 7.94Z" />
              </svg>
              Access Log
            </h3>
            <div className="access-log-header-actions">
              <span
                className="access-log-hint"
                title="Tracks when this stash was accessed via API, MCP, or the web dashboard"
              >
                Shows recent access from all channels
              </span>
              {/* Exports exactly the rows on screen — the loaded page after
                  the source chips — so the file never claims more history
                  than the tab showed. */}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() =>
                  downloadTextFile(
                    accessLogCsvFilename(stash.id),
                    buildAccessLogCsv(visibleLog),
                    'text/csv;charset=utf-8',
                  )
                }
                disabled={visibleLog.length === 0}
                title="Download the entries shown below as a CSV file"
              >
                Export CSV
              </button>
              {/* The log is fetched once when the tab is opened and never again,
                  so new agent/API hits only appeared after navigating away and
                  back. This is the missing manual refresh — the error state has
                  had its own Retry since it shipped, but the success path had
                  no way to re-read at all. */}
              <button
                className="btn btn-sm btn-ghost access-log-refresh"
                onClick={() => setLogReloadKey((k) => k + 1)}
                disabled={logLoading}
                aria-busy={logLoading || undefined}
                title="Reload the access log"
                aria-label="Refresh access log"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7 7 0 0 1 15 8a.75.75 0 0 1-1.5 0 5.5 5.5 0 0 0-5.5-5.5Zm-6.203 5.5a.75.75 0 0 1 .75.75A5.5 5.5 0 0 0 12.131 11.63l-1.204-1.204A.25.25 0 0 1 11.104 10h3.646a.25.25 0 0 1 .25.25v3.646a.25.25 0 0 1-.427.177l-1.38-1.38A7 7 0 0 1 1.047 8.75a.75.75 0 0 1 .75-.75Z" />
                </svg>
                {logLoading ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>
          {/* Only the FIRST load swaps the panel for a spinner. A manual
              refresh keeps the current entries on screen (the button carries
              its own "Refreshing…" state), mirroring the dashboard's
              keep-the-grid-visible refresh instead of flashing to empty. */}
          {logLoading && accessLog.length === 0 ? (
            <div className="loading" role="status" aria-live="polite">
              <Spinner size={16} />
              <span style={{ marginLeft: 10 }}>Loading access log...</span>
            </div>
          ) : logError ? (
            <div className="access-log-empty" role="alert">
              <svg
                width="24"
                height="24"
                viewBox="0 0 16 16"
                fill="currentColor"
                style={{ marginBottom: 8, color: 'var(--text-danger, #f85149)' }}
                aria-hidden="true"
              >
                <path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z" />
              </svg>
              <p>Failed to load access log.</p>
              <button
                className="btn btn-sm btn-secondary"
                onClick={() => setLogReloadKey((k) => k + 1)}
              >
                Retry
              </button>
            </div>
          ) : accessLog.length === 0 ? (
            <div className="access-log-empty">
              <svg
                width="24"
                height="24"
                viewBox="0 0 16 16"
                fill="currentColor"
                style={{ marginBottom: 8 }}
                aria-hidden="true"
              >
                <path d="M1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0ZM8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0Zm.5 4.75a.75.75 0 0 0-1.5 0v3.5a.75.75 0 0 0 .37.65l2.5 1.5a.75.75 0 1 0 .77-1.29L8.5 7.94Z" />
              </svg>
              <p>No access recorded yet.</p>
              <span className="access-log-hint">
                Access events are logged when this stash is read via API, MCP, or UI.
              </span>
            </div>
          ) : (
            <>
              {/* One chip per channel, shown only once the loaded page mixes
                  them — with a single-source log the chips would be buttons
                  that can only empty the list. Answers "did an agent read
                  this, or was that just me opening the tab?" without scanning
                  every badge. */}
              {showLogSourceFilter && (
                <div
                  className="access-log-filter"
                  role="group"
                  aria-label="Filter access log by source"
                >
                  <button
                    type="button"
                    className={`access-log-filter-chip${logSource === 'all' ? ' active' : ''}`}
                    onClick={() => setLogSource('all')}
                    aria-pressed={logSource === 'all'}
                    title="Show access from every channel"
                  >
                    All <span className="access-log-filter-count">{accessLog.length}</span>
                  </button>
                  {ACCESS_SOURCES.map((source) => (
                    <button
                      key={source}
                      type="button"
                      className={`access-log-filter-chip${logSource === source ? ' active' : ''}`}
                      onClick={() => setLogSource(source)}
                      aria-pressed={logSource === source}
                      // A channel with no entries on this page stays visible
                      // (so the row keeps its width while paging) but cannot
                      // be selected into an empty list.
                      disabled={logSourceCounts[source] === 0}
                      title={`Show only access via ${source.toUpperCase()}`}
                    >
                      <SourceBadge source={source} />
                      <span className="access-log-filter-count">{logSourceCounts[source]}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="access-log-list" aria-busy={logLoading || undefined}>
                {visibleLog.map((entry) => (
                  <div key={entry.id} className="access-log-entry">
                    <SourceBadge source={entry.source} />
                    <span className="access-log-action">{entry.action}</span>
                    <AccessLogClient ip={entry.ip} userAgent={entry.user_agent} />
                    <RelativeTime dateStr={entry.timestamp} className="access-log-time" />
                  </div>
                ))}
              </div>
              {/* A full page means the log is cut off. Rendering it as if it
                were complete is the one thing an audit trail must not do —
                say how many entries are on screen, and offer the rest up to
                the server's own ceiling. Mirrors the dashboard / sidebar
                "showing N of M" + "Load more" pattern. */}
              {accessLog.length >= logLoadedLimit && (
                <div className="access-log-footer">
                  <span className="access-log-hint">
                    Showing the {accessLog.length} most recent entries.
                    {/* The chips filter this fetched window, not the whole
                        log — say so, or the shorter list would read as if
                        the server had returned that many. */}
                    {logSource !== 'all' &&
                      ` ${visibleLog.length} of them via ${logSource.toUpperCase()}.`}
                    {logLoadedLimit >= ACCESS_LOG_MAX && ' This is the maximum the server returns.'}
                  </span>
                  {logLoadedLimit < ACCESS_LOG_MAX && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() =>
                        setLogLimit((limit) =>
                          Math.min(limit + ACCESS_LOG_PAGE_SIZE, ACCESS_LOG_MAX),
                        )
                      }
                      disabled={logLoading}
                      aria-busy={logLoading || undefined}
                    >
                      {logLoading ? 'Loading…' : 'Show more'}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'history' && (
        // Wrapper only exists to carry the tabpanel semantics — VersionHistory
        // renders several different roots (list / detail / diff), so the role
        // cannot live on the component itself.
        <div
          role="tabpanel"
          id="viewer-panel-history"
          aria-labelledby="viewer-tab-history"
          tabIndex={0}
        >
          <VersionHistory
            // Remount on stash switch: the internal sub-view (version detail /
            // diff panel) would otherwise keep showing the PREVIOUS stash's
            // version content under the new stash's header.
            key={stash.id}
            stashId={stash.id}
            currentVersion={stash.version}
            onRestore={(restored) => {
              onStashUpdated?.(restored);
              onVersionRestored?.(restored);
            }}
          />
        </div>
      )}
    </div>
  );
}
