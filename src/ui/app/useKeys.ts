import { useLayoutEffect, useRef } from 'react';
import { containsAppModal } from '../../utils/nested-modal';
import { closeTop, modalOpen } from './layers';
import { back, getHere } from './nav';

/**
 * Single keys of a screen, in one place so that they never collide with text:
 *
 *     useKeys({ e: () => go(to.edit(id)), 1: () => show('page') });
 *
 * They rest in text fields, with Ctrl, Alt or Cmd, while a menu or dialog is
 * open and when an element has already used the key. Taken by the shell:
 * `/` `n` `?` and Esc (see `layers.ts`). Arrows and Enter belong to the plane,
 * table or list itself (`onKeyDown` there). New keys go into `Help.tsx` too.
 */
export type Keys = Record<string, (event: KeyboardEvent) => void>;

const NO_TEXT = /^(button|checkbox|radio|range|file|submit|reset|color)$/;

export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !NO_TEXT.test(target.type);
  return target.isContentEditable || /^(TEXTAREA|SELECT)$/.test(target.tagName);
}

/** A menu or dialog is open: what lies under it rests. */
export const isBlocked = () => modalOpen() || containsAppModal(document, '[aria-modal="true"]');

export function useKeys(keys: Keys, active = true): void {
  const latest = useRef(keys);
  // Before the first paint: what can be seen can be used.
  useLayoutEffect(() => {
    latest.current = keys;
  });
  useLayoutEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey || isTextField(event.target)) return;
      const run = Object.hasOwn(latest.current, event.key) && latest.current[event.key];
      if (!run || isBlocked()) return;
      event.preventDefault();
      run(event);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);
}

/**
 * Esc for the whole page, once in the shell. On `window`, so the reused
 * components, which listen on `document`, come first and can keep it.
 */
export function useEscape(active: boolean): void {
  useLayoutEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const inField = isTextField(event.target);
      if (closeTop(inField)) event.preventDefault();
      else if (!inField && !isBlocked() && getHere().route.screen !== 'start') back();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);
}
