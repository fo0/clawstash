import { copyToClipboard } from '../../utils/clipboard';
import { COPY_TOAST_DURATION_MS } from '../../utils/constants';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const COPY_ATTR = 'data-clawstash-copy';
const BUTTON_SELECTOR = `button[type="button" i][${COPY_ATTR}]`;
const LABEL_ATTR = 'data-clawstash-copy-label';
const STATUS_ATTR = 'data-clawstash-copy-status';
const FALLBACK_ATTR = 'data-clawstash-copy-fallback';

function indexIds(doc: Document) {
  const ids = new Map<string, Element | null>();
  for (const element of doc.querySelectorAll('[id]')) {
    ids.set(element.id, ids.has(element.id) ? null : element);
  }
  return ids;
}

function copyTarget(button: HTMLButtonElement, ids: ReturnType<typeof indexIds>) {
  const id = button.getAttribute(COPY_ATTR);
  // An HTML ID is nonempty and has no ASCII whitespace. Compare it literally:
  // a Unicode character, colon or period is part of the ID, not CSS syntax.
  if (!id || /[\t\n\f\r ]/.test(id)) return null;
  const pre = ids.get(id);
  if (pre?.namespaceURI !== HTML_NS || pre.localName !== 'pre') return null;
  const text = pre.textContent;
  return text?.trim() ? { id, text } : null;
}

// Never overwrite report structure or hide a container holding a button or PRE.
function inlineFeedback(doc: Document, attr: typeof STATUS_ATTR | typeof FALLBACK_ATTR) {
  return [...doc.querySelectorAll<HTMLElement>(`:is(span, small, p)[${attr}]`)].filter(
    (node) =>
      node.namespaceURI === HTML_NS && !node.closest('button, pre') && !node.children.length,
  );
}

function isUnavailable(button: HTMLButtonElement) {
  return button.closest('[inert], [aria-disabled="true" i]') !== null;
}

/** Bind app-owned behavior to one loaded srcdoc, never code from the report. */
export function bindHtmlPreviewCopy(doc: Document, isCurrent: () => boolean): () => void {
  const view = doc.defaultView;
  const buttons = doc.querySelectorAll<HTMLButtonElement>(BUTTON_SELECTOR);
  if (!view || !buttons.length) return () => {};

  const ids = indexIds(doc);
  const enabled = new Set<HTMLButtonElement>();
  const enabledIds = new Set<string>();
  for (const button of buttons) {
    if (!(button instanceof view.HTMLButtonElement) || isUnavailable(button)) continue;
    const target = copyTarget(button, ids);
    if (!target) continue;
    const wasDisabled = button.disabled;
    button.disabled = false;
    if (button.matches(':disabled')) {
      // A disabled fieldset still owns this control's enabled state.
      button.disabled = wasDisabled;
      continue;
    }
    enabled.add(button);
    enabledIds.add(target.id);
  }
  if (!enabled.size) return () => {};

  const statuses = inlineFeedback(doc, STATUS_ATTR);
  const hints = inlineFeedback(doc, FALLBACK_ATTR);
  for (const hint of hints) {
    const id = hint.getAttribute(FALLBACK_ATTR)!;
    if (id === '' || enabledIds.has(id)) hint.hidden = true;
  }

  let active = true;
  let latestClick = 0;
  const resetLabels = new Map<HTMLButtonElement, () => void>();
  const showResult = (button: HTMLButtonElement, id: string, copied: boolean) => {
    for (const hint of hints) {
      const key = hint.getAttribute(FALLBACK_ATTR);
      if (key === '' || key === id) hint.hidden = copied;
    }
    const matched = statuses.filter((node) => node.getAttribute(STATUS_ATTR) === id);
    const message = copied ? 'Copied' : 'Copy failed';
    if (matched.length) {
      for (const node of matched) {
        node.textContent = copied ? message : `${message}. Copy the text manually.`;
      }
      return;
    }

    // A label is optional compact feedback when there is no separate status.
    const labels = button.querySelectorAll(`span[${LABEL_ATTR}]`);
    const label = labels[0];
    if (labels.length !== 1 || label.namespaceURI !== HTML_NS || label.children.length) return;
    resetLabels.get(button)?.();
    const original = label.textContent;
    const reset = () => {
      clearTimeout(timer);
      label.textContent = original;
      resetLabels.delete(button);
    };
    const timer = setTimeout(reset, COPY_TOAST_DURATION_MS);
    label.textContent = message;
    resetLabels.set(button, reset);
  };

  const onClick = (event: MouseEvent) => {
    if (!event.isTrusted || event.button !== 0 || !isCurrent()) return;
    if (!(event.target instanceof view.Element)) return;
    const button = event.target.closest<HTMLButtonElement>(BUTTON_SELECTOR);
    if (!button || !enabled.has(button) || button.matches(':disabled') || isUnavailable(button))
      return;

    // Revalidate in the current document, not in the app or another frame.
    const target = copyTarget(button, indexIds(doc));
    if (!target) return;
    event.preventDefault();
    const click = ++latestClick;
    const stillCurrent = () => active && click === latestClick && isCurrent();
    void copyToClipboard(target.text, stillCurrent).then((copied) => {
      if (stillCurrent()) showResult(button, target.id, copied);
    });
  };
  doc.addEventListener('click', onClick);
  return () => {
    active = false;
    doc.removeEventListener('click', onClick);
    for (const reset of resetLabels.values()) reset();
  };
}
