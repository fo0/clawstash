let latestRequest = 0;
const MAX_GESTURE_WAIT_MS = 500;

let writing = false;
let wakeWaiter: ((available: boolean) => void) | undefined;

// Only the latest click can wait; expiring it neither starts a write nor
// unlocks a native operation still in flight.
function waitForWriter(signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const cancel = () => finish(false);
    const finish = (available: boolean) => {
      signal.removeEventListener('abort', cancel);
      wakeWaiter = undefined;
      resolve(available);
    };
    wakeWaiter = finish;
    signal.addEventListener('abort', cancel, { once: true });
  });
}

// A native refusal can arrive on a later task even without a permission
// prompt. Permit its fallback briefly, but not after a different gesture.
function watchCopyGesture() {
  const active = document.activeElement;
  const frameDoc = active instanceof HTMLIFrameElement ? active.contentDocument : null;
  const controller = new AbortController();
  const stop = () => controller.abort();
  const options = { capture: true, passive: true, signal: controller.signal };
  for (const doc of [document, frameDoc]) {
    for (const event of ['pointerdown', 'keydown', 'copy', 'cut', 'paste']) {
      doc?.addEventListener(event, stop, options);
    }
  }
  window.addEventListener('blur', stop, { signal: controller.signal });
  const deadline = performance.now() + MAX_GESTURE_WAIT_MS;
  const timer = setTimeout(stop, MAX_GESTURE_WAIT_MS);
  return {
    signal: controller.signal,
    current: () =>
      !controller.signal.aborted &&
      performance.now() < deadline &&
      document.activeElement === active &&
      document.hasFocus() &&
      navigator.userActivation?.isActive !== false,
    dispose: () => {
      clearTimeout(timer);
      stop();
    },
  };
}

interface CopyOptions {
  isCurrent?: () => boolean;
  onCurrentResult?: (copied: boolean) => void;
}

/**
 * Copy text to clipboard with fallback for non-HTTPS environments.
 * Only the latest request may run a deferred fallback or publish its result
 * through onCurrentResult, and only while the caller's context is still current.
 * A modern write that the browser has already performed cannot be undone.
 */
export async function copyToClipboard(
  text: string,
  { isCurrent, onCurrentResult }: CopyOptions = {},
): Promise<boolean> {
  const request = ++latestRequest;
  const isLatest = () => request === latestRequest && isCurrent?.() !== false;
  wakeWaiter?.(false);
  if (!isLatest()) return false;
  let gesture: ReturnType<typeof watchCopyGesture> | undefined;
  if (writing) {
    gesture = watchCopyGesture();
    if (
      !(await waitForWriter(gesture.signal)) ||
      !isLatest() ||
      !gesture.current() ||
      !navigator.userActivation?.isActive
    ) {
      gesture.dispose();
      if (isLatest()) onCurrentResult?.(false);
      return false;
    }
  }
  let copied = false;
  writing = true;
  try {
    try {
      if (navigator.clipboard?.writeText) {
        gesture ??= watchCopyGesture();
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      // Clipboard API failed (no focus, permissions), try fallback.
    }
    if (!copied && isLatest() && (!gesture || gesture.current()))
      copied = copyWithLegacyTextarea(text, isLatest);
  } finally {
    gesture?.dispose();
    writing = false;
    wakeWaiter?.(true);
  }
  if (onCurrentResult && isLatest()) onCurrentResult(copied);
  return copied;
}

function copyWithLegacyTextarea(text: string, isLatest: () => boolean): boolean {
  // Textarea values normalize CR and CRLF to LF. Don't report a changed copy as success.
  if (text.includes('\r')) return false;

  // Fallback: hidden textarea + execCommand. Always remove the field and give
  // focus back, including when a browser rejects the command by throwing.
  const active = document.activeElement;
  // Focusing an iframe element does not necessarily restore focus to the
  // button inside it. Remember that actual control before borrowing focus.
  const frameDoc = active instanceof HTMLIFrameElement ? active.contentDocument : null;
  const frameActive = frameDoc?.activeElement;
  const previouslyFocused =
    frameDoc?.defaultView &&
    frameActive instanceof frameDoc.defaultView.HTMLElement &&
    frameActive !== frameDoc.body
      ? frameActive
      : active instanceof HTMLElement
        ? active
        : null;
  let textarea: HTMLTextAreaElement | undefined;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    // readOnly still allows selection/copy but stops iOS from opening the
    // on-screen keyboard when the textarea is focused.
    textarea.readOnly = true;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    return isLatest() && document.activeElement === textarea && document.execCommand('copy');
  } catch {
    return false;
  } finally {
    if (textarea) {
      textarea.remove();
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    }
  }
}
