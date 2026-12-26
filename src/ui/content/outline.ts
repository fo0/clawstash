/** One heading of a rendered Markdown file. */
export interface OutlineItem {
  /** The `id` of the heading in the page. */
  id: string;
  text: string;
  /** 1 to 6. */
  level: number;
  /** Line of the heading in the stored text; 0 for a heading written as raw HTML. */
  line: number;
}

/**
 * Slug of a heading the way GitHub builds it, so links into a file (`#usage`)
 * resolve: lower case, letters, marks, digits and hyphens, blanks as hyphens.
 */
export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
  // "!!!" would leave an empty id; the caller numbers repeats.
  return slug || 'heading';
}

/** Headings with an id under `root`, in page order, without their `#` anchor. */
export function readOutline(root: ParentNode): OutlineItem[] {
  const out: OutlineItem[] = [];
  root.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((el) => {
    const anchor = el.querySelector('.heading-anchor')?.textContent ?? '';
    const text = (el.textContent ?? '').slice(anchor.length).trim();
    if (!el.id || !text) return;
    const line = Number(el.getAttribute('data-line')) || 0;
    out.push({ id: el.id, text, level: Number(el.tagName[1]), line });
  });
  return out;
}

/**
 * The element that shows a line of the stored text inside a mounted `Content`:
 * the innermost one that holds it, else the last one before it. Works for the
 * page of a Markdown file and for code; null for HTML, diagrams and files.
 * In a very long file only lines named in `marks.lines` are sure to be drawn;
 * for any other line this is the still empty piece it belongs to.
 */
export function lineElement(root: ParentNode, line: number): HTMLElement | null {
  let holds: HTMLElement | null = null;
  let before: HTMLElement | null = null;
  for (const el of root.querySelectorAll<HTMLElement>('[data-line]')) {
    const from = Number(el.dataset.line);
    if (!(from <= line)) continue;
    before = el;
    if (Number(el.dataset.end ?? from) >= line) holds = el;
  }
  return holds ?? before ?? root.querySelector<HTMLElement>('[data-line]');
}
