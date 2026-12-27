/**
 * The focus never falls to `<body>` because its element went away: switched to
 * another view, deleted, disabled. If nothing else takes the focus within a
 * frame, it goes to
 *
 * 1. the replacement: an element with the same `data-focus`, which names what
 *    stands in several places (`<Seg>` marks its buttons);
 * 2. the nearest container that is still there: one with `tabindex`, a section,
 *    a form, a landmark. For a notice that is where the reader was before;
 * 3. the heading of the screen.
 *
 * Nothing scrolls, and the ring shows only for the keyboard. Once for the whole
 * page, started by the shell; a dialog, menu or field that sets the focus itself
 * always wins.
 */
const PLACES =
  '[tabindex], section, form, nav, header, article, aside, fieldset, [role="region"], [role="group"]';

const usable = (element: HTMLElement): boolean =>
  element.isConnected &&
  !element.matches(':disabled') &&
  !element.closest('[hidden], [inert]') &&
  // Not in a test DOM.
  (element.checkVisibility?.({ checkVisibilityCSS: true }) ?? true);

interface Held {
  element: HTMLElement;
  /** The elements around it at that time, the nearest first. */
  around: HTMLElement[];
}

function holdOf(element: HTMLElement): Held {
  const around: HTMLElement[] = [];
  for (let at = element.parentElement; at; at = at.parentElement) around.push(at);
  return { element, around };
}

export function keepFocus(root: HTMLElement): () => void {
  /** What has the focus, as long as the reader did not leave it. */
  let held: Held | null = null;
  /** The same within the screen, for what lies above it. */
  let inScreen: Held | null = null;
  /** Where the focus was put here: whom it belongs to may still come (back). */
  let lent: { to: HTMLElement; from: Held } | null = null;
  let byKey = false;
  let frame = 0;

  const free = () => {
    const { activeElement: now } = document;
    return !now || now === document.body || (now === held?.element && !usable(held.element));
  };
  const give = (element: HTMLElement, from: Held) => {
    const bare = !element.hasAttribute('tabindex') && element.matches(PLACES);
    if (bare) {
      element.tabIndex = -1;
      element.addEventListener('blur', () => element.removeAttribute('tabindex'), { once: true });
    }
    element.focus({ preventScroll: true, focusVisible: byKey });
    lent = { to: element, from };
  };
  const ownPlace = ({ element }: Held): HTMLElement | undefined => {
    if (usable(element)) return element;
    const name = element.dataset.focus;
    if (!name) return undefined;
    const all = root.querySelectorAll<HTMLElement>(`[data-focus="${CSS.escape(name)}"]`);
    return [...all].find(usable);
  };
  const nearest = ({ around }: Held) =>
    around.find((it) => it !== root && root.contains(it) && it.matches(PLACES) && usable(it));

  const settle = () => {
    if (!held || !free()) return;
    if (usable(held.element)) {
      held = null;
      return;
    }
    // Lost again before the one it belongs to came: that one is still looked for.
    const from = lent?.to === held.element ? lent.from : held;
    const back = held.around.some((it) => it.matches('main')) ? null : inScreen;
    const target =
      ownPlace(from) ??
      nearest(held) ??
      (back && (ownPlace(back) ?? nearest(back))) ??
      root.querySelector<HTMLElement>('main h1[tabindex]');
    // No screen yet: it is looked for again with what comes next.
    if (target) give(target, from);
  };
  /** A frame of its own for whoever takes the focus after drawing. */
  const soon = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(settle);
    });
  };

  const onChange = () => {
    if (lent && document.activeElement === lent.to) {
      const own = ownPlace(lent.from);
      if (own) give(own, lent.from);
    }
    if (held && (!held.element.isConnected || !usable(held.element))) soon();
  };
  const take = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement) || target === document.body) return;
    held = holdOf(target);
    if (target.closest('main')) inScreen = held;
    if (lent && lent.to !== target) lent = null;
  };
  const onFocus = ({ target }: FocusEvent) => take(target);
  const onBlur = ({ target, relatedTarget }: FocusEvent) => {
    if (relatedTarget) return;
    // Some browsers say so while they take the element out. What is still there
    // afterwards was left by the reader.
    setTimeout(() => {
      if (held?.element !== target || document.activeElement !== document.body) return;
      if (usable(held.element)) held = null;
    });
  };
  const onKey = () => {
    byKey = true;
    lent = null;
  };
  const onPointer = () => {
    byKey = false;
    lent = null;
  };

  // This begins after the first screen: something may have the focus already.
  take(document.activeElement);
  const watch = new MutationObserver(onChange);
  watch.observe(root, {
    childList: true,
    subtree: true,
    attributeFilter: ['disabled', 'hidden', 'inert'],
  });
  document.addEventListener('focusin', onFocus);
  document.addEventListener('focusout', onBlur);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onPointer, true);
  return () => {
    cancelAnimationFrame(frame);
    watch.disconnect();
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('focusout', onBlur);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onPointer, true);
  };
}
