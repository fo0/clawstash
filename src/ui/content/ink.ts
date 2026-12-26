import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import type { MermaidTheme } from '../../utils/mermaid';

/**
 * Colours for Mermaid diagrams, read from the theme tokens in use.
 *
 * They go to `renderMermaid` beside the source, never in it. A theme switch
 * changes them, and the diagram is drawn again. The font goes along: it is set
 * on the root of the app, and Mermaid measures labels outside of it.
 */
const TOKENS = {
  fg: '--in-fg',
  muted: '--in-muted',
  line: '--in-line2',
  code: '--in-code',
  ground: '--t-raise',
  accent: '--in-accent',
  onAccent: '--in-on-accent',
} as const;

type Ink = Partial<Record<keyof typeof TOKENS, string>> & { dark: boolean; font?: string };

function readInk(el: Element): string {
  const style = getComputedStyle(el);
  const ink: Ink = {
    dark: !/\blight\b/.test(style.colorScheme),
    font: style.fontFamily || undefined,
  };
  for (const [name, token] of Object.entries(TOKENS)) {
    ink[name as keyof typeof TOKENS] = style.getPropertyValue(token).trim() || undefined;
  }
  return JSON.stringify(ink);
}

/** Kinds that need one plain colour per box; the others tell parts apart by hue. */
const PLAIN_RE =
  /^\s*(?:%%[^\n]*\n\s*)*(?:---\n[^]*?\n---\s*)?(?:%%[^\n]*\n\s*)*(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|requirementDiagram|block)/;
const OWN_THEME_RE = /%%\{[^]*?["']?theme["']?\s*:|^\s*---\n[^]*?\btheme\s*:[^]*?\n---/;

/** Slices apart by hue, all dark enough (or light enough) for their label. */
function pieColours(dark: boolean, ground?: string, fg?: string): Record<string, string> {
  const out: Record<string, string> = { pieOpacity: '1' };
  if (ground && fg) {
    out.pieStrokeColor = out.pieOuterStrokeColor = ground;
    out.pieSectionTextColor = out.pieTitleTextColor = out.pieLegendTextColor = fg;
  }
  for (let i = 0; i < 12; i++) {
    out[`pie${i + 1}`] = `hsl(${(210 + i * 137) % 360}, ${dark ? '32%, 32%' : '48%, 82%'})`;
  }
  return out;
}

function themeFor(source: string, ink: Ink): MermaidTheme {
  if (OWN_THEME_RE.test(source)) return { theme: 'dark', fontFamily: ink.font };
  const { fg, muted, line, code, ground, accent, onAccent, dark, font: fontFamily } = ink;
  return PLAIN_RE.test(source) && fg && code
    ? {
        theme: 'base',
        fontFamily,
        // The other look puts a shadow under every box.
        look: 'classic',
        themeVariables: {
          darkMode: dark,
          background: ground,
          primaryColor: code,
          primaryTextColor: fg,
          primaryBorderColor: line,
          secondaryColor: ground,
          secondaryTextColor: fg,
          secondaryBorderColor: line,
          tertiaryColor: ground,
          tertiaryTextColor: fg,
          tertiaryBorderColor: line,
          lineColor: muted,
          textColor: fg,
          edgeLabelBackground: ground,
          clusterBkg: ground,
          clusterBorder: line,
          noteBkgColor: ground,
          noteTextColor: fg,
          noteBorderColor: line,
          activationBkgColor: code,
          activationBorderColor: line,
          labelBoxBkgColor: ground,
          sequenceNumberColor: onAccent,
          specialStateColor: accent,
          dropShadow: 'none',
        },
      }
    : {
        theme: dark ? 'dark' : 'default',
        fontFamily,
        themeVariables: pieColours(dark, ground, fg),
      };
}

/** Returns a function that names the colours at `ref` for a diagram source; a new one when they change, null before the first look. */
export function useDiagramTheme(
  ref: RefObject<Element | null>,
): ((source: string) => MermaidTheme) | null {
  const [ink, setInk] = useState<string | null>(null);
  useLayoutEffect(() => {
    const read = () => setInk(readInk(ref.current ?? document.documentElement));
    read();
    // The theme is a class on <html>, or follows the system.
    const watch = new MutationObserver(read);
    watch.observe(document.documentElement, { attributes: true });
    const system = window.matchMedia?.('(prefers-color-scheme: light)');
    system?.addEventListener('change', read);
    return () => {
      watch.disconnect();
      system?.removeEventListener('change', read);
    };
  }, [ref]);
  return useMemo(() => {
    if (ink === null) return null;
    const values = JSON.parse(ink) as Ink;
    return (source: string) => themeFor(source, values);
  }, [ink]);
}
