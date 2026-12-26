import { useEffect, useState } from 'react';

/** Less than this is a bar of the browser, no keyboard. */
const KEYBOARD = 120;

/**
 * The keyboard of a phone lies over the page and hides what is at the bottom.
 * Sets `--ed-room` on the page to its height, so the save bar stands above it,
 * and says whether it is there.
 */
export function useKeyboardRoom(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const root = document.documentElement;
    const look = () => {
      // Zoomed in by hand: the page is larger than the window, no keyboard.
      const hidden = view.scale > 1.05 ? 0 : innerHeight - view.height - view.offsetTop;
      const there = hidden > KEYBOARD;
      root.style.setProperty('--ed-room', there ? `${Math.round(hidden)}px` : '0px');
      setOpen(there);
    };
    look();
    view.addEventListener('resize', look);
    view.addEventListener('scroll', look);
    return () => {
      view.removeEventListener('resize', look);
      view.removeEventListener('scroll', look);
      root.style.removeProperty('--ed-room');
    };
  }, []);
  return open;
}
