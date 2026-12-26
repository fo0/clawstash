import { useLayoutEffect, useRef } from 'react';

/**
 * What lies on top. Esc closes the topmost layer only, then goes one screen
 * back; that is done here for all, no screen listens to Esc itself.
 *
 *     useLayer(selected.size > 0, clearSelection);          selection, full screen
 *     useLayer(open, close, { modal: true });               menu, dialog
 *
 * While a modal layer is open the keys of the screen rest. In a text field Esc
 * closes only a modal layer: it must never throw text away.
 */
interface Layer {
  close: () => void;
  modal: boolean;
}
const layers: Layer[] = [];

export function useLayer(active: boolean, close: () => void, { modal = false } = {}): void {
  const latest = useRef(close);
  // Before the first paint, like the keys: Esc closes what can be seen.
  useLayoutEffect(() => {
    latest.current = close;
  });
  useLayoutEffect(() => {
    if (!active) return;
    const layer: Layer = { close: () => latest.current(), modal };
    layers.push(layer);
    return () => void layers.splice(layers.indexOf(layer), 1);
  }, [active, modal]);
}

export const modalOpen = (): boolean => layers.some((layer) => layer.modal);

/** Closes the top layer. False when Esc has nothing to close here. */
export function closeTop(inField: boolean): boolean {
  const top = layers.at(-1);
  if (!top || (inField && !top.modal)) return false;
  top.close();
  return true;
}
