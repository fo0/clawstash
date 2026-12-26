const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const LETTER = /\p{L}/u;
const CODE = 'pre, code, .code-block, .mermaid-placeholder';
const BLOCKS =
  'p, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, table, caption, th, td, dl, dt, dd, summary';

/** By the first letter that is not in code; null without one ("80", a list of commands). */
function readDir(el: Element): 'ltr' | 'rtl' | null {
  const walk = document.createTreeWalker(
    el,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (it) =>
      it instanceof Element && it.matches(CODE)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  );
  while (walk.nextNode()) {
    const { currentNode: node } = walk;
    const letter = node instanceof Text && LETTER.exec(node.data)?.[0];
    if (letter) return RTL.test(letter) ? 'rtl' : 'ltr';
  }
  return null;
}

/**
 * Gives every block of a page the direction of its own text. Not `dir="auto"`:
 * a list would not see the text of its items, which have a direction of their
 * own, and a cell with a number would stand on the wrong side of its column.
 * Only what differs from the block around it is written, so a page without a
 * right-to-left letter stays as it is.
 */
export function direct(body: Element, html: string): void {
  if (!RTL.test(html)) return;
  for (const el of body.querySelectorAll(`${BLOCKS}, ${CODE}`)) {
    if (el.hasAttribute('dir')) continue;
    const own = el.matches(CODE) ? 'ltr' : readDir(el);
    const around = el.closest('[dir]')?.getAttribute('dir') ?? 'ltr';
    if (own && own !== around) el.setAttribute('dir', own);
  }
}
