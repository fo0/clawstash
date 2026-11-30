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

function isReachable(button: HTMLButtonElement) {
  if (
    button.matches(':disabled') ||
    isUnavailable(button) ||
    button.closest('[hidden], [aria-hidden="true" i]')
  ) {
    return false;
  }
  // Only the first direct HTML summary of closed details exposes its contents.
  // Walking all ancestors also handles nested details.
  for (let child: Element = button; child.parentElement; child = child.parentElement) {
    const parent = child.parentElement;
    if (
      parent.namespaceURI !== HTML_NS ||
      parent.localName !== 'details' ||
      parent.hasAttribute('open')
    )
      continue;
    const summary = [...parent.children].find(
      (element) => element.namespaceURI === HTML_NS && element.localName === 'summary',
    );
    if (child !== summary) return false;
  }
  return button.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false;
}

/** Bind app-owned behavior to one loaded srcdoc, never code from the report. */
export function bindHtmlPreviewCopy(doc: Document, isCurrent: () => boolean): () => void {
  const view = doc.defaultView;
  const buttons = doc.querySelectorAll<HTMLButtonElement>(BUTTON_SELECTOR);
  if (!view || !buttons.length) return () => {};

  const ids = indexIds(doc);
  const enabled = new Map<HTMLButtonElement, string>();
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
    enabled.set(button, target.id);
  }
  if (!enabled.size) return () => {};

  const statuses = inlineFeedback(doc, STATUS_ATTR);
  const enabledIds = new Set(enabled.values());
  const hints = inlineFeedback(doc, FALLBACK_ATTR).filter((hint) => {
    const id = hint.getAttribute(FALLBACK_ATTR)!;
    return id === '' || enabledIds.has(id);
  });
  const failedHints = new Set<string>();
  const updateHints = () => {
    if (!hints.length) return;
    const reachableIds = new Set<string>();
    for (const [button, id] of enabled) {
      if (isReachable(button)) reachableIds.add(id);
    }
    for (const hint of hints) {
      const id = hint.getAttribute(FALLBACK_ATTR)!;
      hint.hidden =
        !failedHints.has(id) && (id === '' ? reachableIds.size > 0 : reachableIds.has(id));
    }
  };
  updateHints();

  const onToggle = (event: Event) => {
    if (event.target instanceof view.HTMLDetailsElement && isCurrent()) updateHints();
  };

  let active = true;
  const resetLabels = new Map<HTMLButtonElement, () => void>();
  const showResult = (button: HTMLButtonElement, id: string, copied: boolean) => {
    for (const key of ['', id]) {
      if (copied) failedHints.delete(key);
      else failedHints.add(key);
    }
    updateHints();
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
    void copyToClipboard(target.text, {
      isCurrent: () => active && isCurrent(),
      onCurrentResult: (copied) => showResult(button, target.id, copied),
    });
  };
  doc.addEventListener('click', onClick);
  if (hints.length) doc.addEventListener('toggle', onToggle, true);
  return () => {
    active = false;
    doc.removeEventListener('click', onClick);
    if (hints.length) doc.removeEventListener('toggle', onToggle, true);
    for (const reset of resetLabels.values()) reset();
  };
}
