/**
 * Shared Mermaid renderer used by both the standalone .mmd file viewer
 * and the inline ```mermaid``` markdown blocks.
 *
 * The `mermaid` library is loaded lazily via dynamic import so it stays
 * out of the initial JS bundle (Next.js auto-code-splits dynamic imports).
 * The lib is initialized on first use, and again only when a diagram asks for
 * other colours than the one before it.
 */
import type { default as MermaidApi, MermaidConfig } from 'mermaid';
import { sanitizeSvg } from './svg-sanitize';

/**
 * Look of a diagram. Only this: the caller has no way to the security settings.
 * `fontFamily` is needed where the page around the diagram has another font than
 * `<body>`: Mermaid measures its labels there.
 */
export type MermaidTheme = Pick<MermaidConfig, 'theme' | 'look' | 'themeVariables' | 'fontFamily'>;

let mermaidPromise: Promise<typeof MermaidApi> | null = null;

async function loadMermaid(): Promise<typeof MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid')
      .then((mod) => mod.default)
      .catch((err) => {
        // Reset the cache so a future render can retry the dynamic import.
        // Without this, a transient chunk-load failure poisons all subsequent
        // calls until full page reload.
        mermaidPromise = null;
        throw err;
      });
  }
  return mermaidPromise;
}

let themeInUse: string | null = null;

/**
 * Mermaid applies its theme at `initialize()` time, for every render after it.
 * So this may only run inside the render chain below. A diagram that is already
 * drawn keeps its colours: on a theme switch the caller renders it again.
 */
function applyTheme(mermaid: typeof MermaidApi, theme: MermaidTheme = { theme: 'dark' }): void {
  const key = JSON.stringify(theme);
  if (key === themeInUse) return;
  mermaid.initialize({
    fontFamily: 'inherit',
    ...theme,
    startOnLoad: false,
    securityLevel: 'strict',
    // Callers show the error themselves; without this Mermaid also leaves an
    // error drawing at the end of <body>.
    suppressErrorRendering: true,
  });
  themeInUse = key;
}

export interface MermaidRenderResult {
  svg?: string;
  error?: string;
}

let counter = 0;

function uniqueId(): string {
  counter += 1;
  return `mermaid-${Date.now().toString(36)}-${counter.toString(36)}`;
}

// Every render is funneled through this single promise chain so that at most
// one `mermaid.render()` runs at a time across the whole app. Mermaid keeps
// mutable global state for the duration of a render (it mounts a temporary
// measuring container and swaps the active config/theme), so two renders that
// overlap can clobber each other and emit a blank or corrupted SVG. Inline
// markdown diagrams hydrate several placeholders back-to-back and the
// side-by-side table layout renders multiple at once — exactly the parallel
// pattern that triggers the corruption. Serializing keeps every caller correct
// (the inline hydrator and the standalone .mmd viewer alike). See #286.
let renderChain: Promise<unknown> = Promise.resolve();

/**
 * Render a Mermaid diagram source string to an SVG string.
 * Returns `{svg}` on success, `{error}` on parse/render failure (no throw).
 *
 * Calls are serialized globally: a render only starts once the previous one
 * has settled, so concurrent callers cannot corrupt Mermaid's shared state.
 *
 * `theme` gives the diagram another look than the default dark one. It stands
 * beside the source, never in it, so nobody reads, copies or saves it.
 *
 * Every result passes through `sanitizeSvg()` before it reaches a caller: this
 * is the single funnel in front of all `dangerouslySetInnerHTML` sites for
 * diagrams, so the defense-in-depth pass belongs here rather than in each
 * component.
 */
export async function renderMermaid(
  code: string,
  theme?: MermaidTheme,
): Promise<MermaidRenderResult> {
  const trimmed = code.trim();
  if (!trimmed) return { error: 'Empty diagram source' };
  const run = renderChain.then(async (): Promise<MermaidRenderResult> => {
    try {
      const mermaid = await loadMermaid();
      applyTheme(mermaid, theme);
      const { svg } = await mermaid.render(uniqueId(), trimmed);
      return { svg: sanitizeSvg(svg) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });
  // Keep the chain alive for the next caller regardless of this outcome. `run`
  // itself always resolves (failures are mapped to `{error}` above), so the
  // swallow here is purely defensive.
  renderChain = run.catch(() => undefined);
  return run;
}
