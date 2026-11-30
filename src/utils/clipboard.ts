let latestRequest = 0;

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
  let copied = false;
  // Try modern Clipboard API first
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    // Clipboard API failed (no focus, permissions), try fallback.
  }
  if (!copied && isLatest()) copied = copyWithLegacyTextarea(text, isLatest);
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
