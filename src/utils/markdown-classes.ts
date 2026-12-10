import { CODE_BLOCK_CLASS, CODE_COPY_BTN_CLASS, CODE_COPY_ICON_CLASS } from './code-copy';

/**
 * Class allowlist for rendered Markdown.
 *
 * `marked` passes raw HTML through untouched, so without this a stash
 * description or `.md` file could write `<div class="modal-overlay">` and
 * borrow any rule of the app's own stylesheet — a fixed-position overlay, a
 * fake login card, a spoofed toolbar (UI redress, security sweep #819).
 * Inline `style` is already stripped for the same reason; `class` was the
 * remaining way to reach CSS.
 *
 * The list is exactly what the two Markdown renderers emit themselves
 * (`createDescriptionParser` in `markdown.ts`, `createMdParser` in
 * `StashViewer.tsx`) — `marked` 18 adds no class of its own beyond the
 * `language-*` one on fenced code, and GFM task lists are a bare
 * `<input type="checkbox">`. Each class is also bound to the element and
 * position the renderer puts it in, because a name alone is not enough:
 * `.code-copy-btn` is `position: absolute` and would anchor to whatever
 * positioned ancestor it finds outside a `.code-block`.
 *
 * Adding a class to renderer output means adding it here, or the sanitiser
 * drops it.
 */

/**
 * Prism token classes kept on highlighted code — the ones `app.css` styles
 * (`:is(.code-editor, .file-content) .token.<name>`), pinned against the
 * stylesheet by `markdown-classes.test.ts`.
 *
 * Deliberately not Prism's whole vocabulary: its ~200 token names include
 * generic words (`title`, `list`, `info`, `table`, `content`) that would
 * turn into an open door the day the app styles a class of the same name. A
 * token class no rule matches carries nothing, so dropping it changes the DOM
 * but not the rendering.
 */
export const PRISM_TOKEN_CLASSES: ReadonlySet<string> = new Set([
  'comment',
  'prolog',
  'doctype',
  'cdata',
  'punctuation',
  'namespace',
  'property',
  'tag',
  'boolean',
  'number',
  'constant',
  'symbol',
  'deleted',
  'selector',
  'attr-name',
  'string',
  'char',
  'builtin',
  'inserted',
  'operator',
  'entity',
  'url',
  'atrule',
  'attr-value',
  'keyword',
  'function',
  'class-name',
  'regex',
  'important',
  'variable',
]);

const HEADING_TAGS: ReadonlySet<string> = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function tagOf(el: Element | null): string {
  return el ? el.tagName.toLowerCase() : '';
}

function isAllowedClass(el: Element, name: string): boolean {
  const tag = tagOf(el);
  const parent = el.parentElement;
  switch (name) {
    case CODE_BLOCK_CLASS:
    case 'mermaid-placeholder':
      return tag === 'div';
    case CODE_COPY_BTN_CLASS:
      return (
        tag === 'button' &&
        tagOf(parent) === 'div' &&
        !!parent?.classList.contains(CODE_BLOCK_CLASS)
      );
    case CODE_COPY_ICON_CLASS:
      return (
        tag === 'span' &&
        tagOf(parent) === 'button' &&
        !!parent?.classList.contains(CODE_COPY_BTN_CLASS)
      );
    case 'heading-anchor':
      return tag === 'a' && HEADING_TAGS.has(tagOf(parent));
    case 'token':
      return tag === 'span' && el.closest('code') !== null;
    default:
      if (name.startsWith('language-')) return tag === 'code';
      return (
        PRISM_TOKEN_CLASSES.has(name) &&
        tag === 'span' &&
        el.classList.contains('token') &&
        el.closest('code') !== null
      );
  }
}

/**
 * Reduce an element's `class` to the allowlisted names; remove the attribute
 * when none is left. An attribute whose every class is allowed is left
 * untouched, so renderer output stays byte-identical.
 *
 * The parent checks read the parent's class list, so the caller must visit
 * parents before children — `querySelectorAll('*')` does (document order).
 */
export function restrictMarkdownClasses(el: Element): void {
  if (!el.hasAttribute('class')) return;
  const names = [...el.classList];
  const kept = names.filter((name) => isAllowedClass(el, name));
  if (kept.length === 0) {
    el.removeAttribute('class');
  } else if (kept.length !== names.length) {
    el.setAttribute('class', kept.join(' '));
  }
}
