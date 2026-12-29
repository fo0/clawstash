// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STAY_MS, useAway, useScrolls } from '../useAway';

const HEIGHT = 3000;

function Stash({ active = true, id = 'a' }) {
  const sheet = useRef<HTMLDivElement>(null);
  useAway(sheet, active, id);
  useScrolls(sheet, true);
  return (
    <main>
      <div ref={sheet}>
        <nav className="sp-list">
          <button>a file</button>
        </nav>
        <div className="sp-view" data-mode="roll" />
      </div>
      <nav className="sp-band">
        <a href="/stash/x">x</a>
        <button>more</button>
      </nav>
    </main>
  );
}

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const away = () => !('band' in $('main').dataset);
/** How much of the band is there. */
const there = () => Number($('.sp-band').style.getPropertyValue('--sp-there'));
/** A stash that was just opened, with its band all there. */
const open = () => {
  const it = render(<Stash />);
  vi.advanceTimersByTime(200);
  expect([away(), there()]).toEqual([false, 1]);
  return it;
};
const low = () => innerHeight - 20;
/** The text stands at `y` now, whoever moved it. */
const jump = (y: number) => {
  $('.sp-view').scrollTop = y;
  fireEvent.scroll($('.sp-view'));
};
const wheel = (y: number) => {
  fireEvent.wheel($('.sp-view'));
  jump(y);
};
const pointer = (type: string, target: Element, more: Record<string, unknown>) => {
  const event = new MouseEvent(type, { bubbles: true });
  for (const [name, value] of Object.entries(more)) Object.defineProperty(event, name, { value });
  fireEvent(target, event);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(HEIGHT);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the band', () => {
  it('goes while one reads down and comes back as far as one scrolls up', () => {
    open();
    wheel(1000);
    expect([away(), there()]).toEqual([true, 0]);
    wheel(980);
    expect(there()).toBe(0);
    wheel(900);
    expect(there()).toBeGreaterThan(0.05);
    expect(there()).toBeLessThan(0.15);
    wheel(800);
    expect(there()).toBeGreaterThan(0.35);
    expect(there()).toBeLessThan(0.45);
    // No click below half.
    expect(away()).toBe(true);
    wheel(760);
    expect(there()).toBeLessThan(1);
    expect(away()).toBe(false);
    wheel(700);
    expect([away(), there()]).toEqual([false, 1]);
    wheel(800);
    expect([away(), there()]).toEqual([true, 0]);
  });

  it('fades again at a rest below half, and the way so far still counts', () => {
    open();
    wheel(1000);
    wheel(900);
    const hint = there();
    vi.advanceTimersByTime(300);
    expect(there()).toBe(hint);
    vi.advanceTimersByTime(200);
    expect(there()).toBe(0);
    wheel(800);
    expect(there()).toBeGreaterThan(0.35);
    vi.advanceTimersByTime(500);
    expect([away(), there()]).toEqual([true, 0]);
    wheel(740);
    expect(there()).toBeLessThan(1);
    // From half on the rest completes it.
    vi.advanceTimersByTime(500);
    expect([away(), there()]).toEqual([false, 1]);
  });

  it('has no steps in between without motion', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (media) => ({ media, matches: media.includes('reduced-motion') }) as MediaQueryList,
    );
    open();
    wheel(1000);
    wheel(800);
    expect([away(), there()]).toEqual([true, 0]);
    wheel(760);
    expect([away(), there()]).toEqual([false, 1]);
  });

  it('does not mind a few pixels, neither way', () => {
    open();
    for (const y of [10, 4, 14, 8, 18]) wheel(y);
    expect(away()).toBe(false);
    wheel(800);
    for (const y of [790, 796, 784, 792]) wheel(y);
    expect([away(), there()]).toEqual([true, 0]);
    // Slow, but on and on.
    for (let y = 780; y > 480; y -= 10) wheel(y);
    expect([away(), there()]).toEqual([false, 1]);
  });

  it('is there at both ends of the text, and does not go right before the last one', () => {
    open();
    wheel(500);
    wheel(HEIGHT - 800);
    expect(away()).toBe(false);
    wheel(HEIGHT - 800 - 100);
    wheel(HEIGHT - 800 - 50);
    expect(away()).toBe(false);
    wheel(1000);
    wheel(1100);
    expect(away()).toBe(true);
    wheel(0);
    expect(away()).toBe(false);
  });

  it('stays when the app scrolls', () => {
    open();
    jump(700);
    expect(away()).toBe(false);
    // A click in the list, right after the wheel.
    wheel(705);
    fireEvent.click($('.sp-list button'));
    jump(1500);
    expect(away()).toBe(false);
    // Long after the wheel.
    fireEvent.wheel($('.sp-view'));
    vi.advanceTimersByTime(1000);
    jump(1800);
    expect(away()).toBe(false);
  });

  it('does not come for the app, not even at an end of the text', () => {
    open();
    wheel(1500);
    vi.advanceTimersByTime(1000);
    jump(0);
    expect(away()).toBe(true);
    vi.advanceTimersByTime(1000);
    jump(HEIGHT - 800);
    expect(away()).toBe(true);
  });

  it('goes with the keys and with the bar as well', () => {
    open();
    fireEvent.keyDown(document.body, { key: 'PageDown' });
    jump(600);
    expect(away()).toBe(true);
    wheel(500);
    pointer('pointerdown', $('.sp-view'), { offsetX: 1004, clientY: 100 });
    vi.advanceTimersByTime(5000);
    jump(900);
    expect(away()).toBe(true);
  });

  it.each(['.sp-band button', '.sp-band a'])('comes back when the focus goes to %s', (inside) => {
    open();
    wheel(500);
    $(inside).focus();
    expect(away()).toBe(false);
  });

  it('comes back when the pointer goes to the lowest strip, not when a finger scrolls there', () => {
    open();
    wheel(500);
    pointer('pointermove', $('.sp-view'), { clientY: innerHeight - 100 });
    pointer('pointermove', $('.sp-view'), { clientY: innerHeight - 20, pointerType: 'touch' });
    expect(away()).toBe(true);
    pointer('pointermove', $('.sp-view'), { clientY: innerHeight - 20 });
    expect(away()).toBe(false);
  });

  it('gives the last lines of pages that turn to the pointer', () => {
    open();
    vi.advanceTimersByTime(STAY_MS);
    $('.sp-view').dataset.mode = 'pages';
    pointer('pointermove', $('.sp-view'), { clientY: innerHeight - 30 });
    expect(away()).toBe(true);
    pointer('pointermove', $('.sp-view'), { clientY: innerHeight - 10 });
    expect(away()).toBe(false);
  });

  it('goes for a press into the text, and stays away while the mouse marks some', () => {
    open();
    const at = { clientY: innerHeight - 20 };
    pointer('pointerdown', $('.sp-view'), { button: 0, clientY: 300 });
    expect(away()).toBe(true);
    pointer('pointermove', $('.sp-view'), { ...at, buttons: 1 });
    wheel(HEIGHT - 800);
    expect(away()).toBe(true);
    pointer('pointerup', $('.sp-view'), at);
    pointer('pointermove', $('.sp-view'), { clientY: innerHeight - 21 });
    expect(away()).toBe(false);
  });

  it('goes for good when the mouse begins to mark text, however it was held or on its way', () => {
    open();
    const press = () => pointer('pointerdown', $('.sp-view'), { button: 0, clientY: 300 });
    wheel(1500);
    wheel(1230);
    expect(there()).toBeGreaterThan(0.5);
    press();
    vi.advanceTimersByTime(1000);
    expect([away(), there()]).toEqual([true, 0]);
    pointer('pointerup', $('.sp-view'), {});
    const link = $('.sp-band a');
    vi.spyOn(link, 'matches').mockReturnValue(true);
    link.focus();
    expect(away()).toBe(false);
    press();
    link.blur();
    expect([away(), there()]).toEqual([true, 0]);
  });

  it('comes back after a tap in the lowest strip, not under the finger', () => {
    open();
    wheel(500);
    const at = { clientY: innerHeight - 20 };
    pointer('pointerdown', $('.sp-view'), { ...at, pointerType: 'touch' });
    expect(away()).toBe(true);
    pointer('click', $('.sp-view'), { ...at, detail: 1 });
    expect([away(), there()]).toEqual([false, 1]);
  });

  it('comes back for a finger over a report, which nobody hears of, not for one jump', () => {
    open();
    wheel(1500);
    vi.advanceTimersByTime(1000);
    jump(1300);
    vi.advanceTimersByTime(1000);
    jump(1100);
    expect([away(), there()]).toEqual([true, 0]);
    vi.advanceTimersByTime(1000);
    for (let y = 1080; y > 700; y -= 20) {
      jump(y);
      vi.advanceTimersByTime(16);
    }
    expect([away(), there()]).toEqual([false, 1]);
  });

  it('lets go of a button that was clicked, so that no key presses it', () => {
    open();
    const button = $('.sp-band button');
    const seen = vi.spyOn(button, 'matches').mockReturnValue(false);
    button.focus();
    wheel(500);
    expect(away()).toBe(true);
    expect(document.activeElement).toBe(document.body);
    // The focus one sees keeps it there.
    seen.mockReturnValue(true);
    button.focus();
    wheel(700);
    expect(away()).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it('fades in once for a stash, not for another tab of it, and again for the next one', () => {
    const { rerender } = render(<Stash active={false} />);
    vi.advanceTimersByTime(1000);
    // What belongs to it is not loaded yet.
    expect(away()).toBe(true);
    rerender(<Stash />);
    expect(away()).toBe(true);
    vi.advanceTimersByTime(200);
    expect([away(), there()]).toEqual([false, 1]);
    // Details have no band.
    rerender(<Stash active={false} />);
    expect(away()).toBe(true);
    rerender(<Stash />);
    vi.advanceTimersByTime(1000);
    expect(away()).toBe(true);
    rerender(<Stash id="b" />);
    expect(away()).toBe(true);
    vi.advanceTimersByTime(200);
    expect(away()).toBe(false);
    rerender(<Stash id="a" />);
    vi.advanceTimersByTime(200);
    expect(away()).toBe(false);
  });

  it('goes by itself, and the time runs again each time it is all there', () => {
    open();
    vi.advanceTimersByTime(STAY_MS - 300);
    expect(away()).toBe(false);
    pointer('pointermove', $('.sp-view'), { clientY: low() });
    vi.advanceTimersByTime(STAY_MS - 100);
    expect(away()).toBe(false);
    vi.advanceTimersByTime(200);
    expect([away(), there()]).toEqual([true, 0]);
    // It comes and goes under a pointer that rests: that is no move.
    pointer('pointermove', $('.sp-view'), { clientY: low() });
    expect(away()).toBe(true);
    // At an end of the text too.
    wheel(500);
    wheel(0);
    expect(away()).toBe(false);
    vi.advanceTimersByTime(STAY_MS);
    expect(away()).toBe(true);
  });

  it('stays under the mouse, and goes after it has left, wherever to', () => {
    open();
    pointer('pointerover', $('.sp-band a'), {});
    vi.advanceTimersByTime(STAY_MS * 3);
    expect(away()).toBe(false);
    // Into a page in a frame, where nobody hears of it any more.
    pointer('pointerout', $('.sp-band a'), {});
    vi.advanceTimersByTime(STAY_MS - 100);
    expect(away()).toBe(false);
    vi.advanceTimersByTime(100);
    expect(away()).toBe(true);
  });

  it('is not held by the hover a tap leaves behind', () => {
    open();
    pointer('pointerover', $('.sp-band a'), { pointerType: 'touch' });
    vi.advanceTimersByTime(STAY_MS);
    expect(away()).toBe(true);
  });

  it('stays with the focus one sees, and goes once that has left', () => {
    open();
    const link = $('.sp-band a');
    vi.spyOn(link, 'matches').mockReturnValue(true);
    link.focus();
    vi.advanceTimersByTime(STAY_MS * 3);
    expect(away()).toBe(false);
    link.blur();
    vi.advanceTimersByTime(STAY_MS - 100);
    expect(away()).toBe(false);
    vi.advanceTimersByTime(100);
    expect(away()).toBe(true);
  });

  it('hands the wheel over it on to the text below', () => {
    open();
    const by = vi.fn();
    const view = $('.sp-view');
    Object.assign(view, { scrollBy: by });
    Object.assign(document, { elementsFromPoint: () => [$('.sp-band a'), $('.sp-band'), view] });
    const told = vi.fn();
    view.addEventListener('wheel', told);
    fireEvent.wheel($('.sp-band a'), { deltaY: 120 });
    expect(by).toHaveBeenCalledWith(0, 120);
    // Split turns its pages by it.
    expect(told).toHaveBeenCalledTimes(1);
    fireEvent.wheel($('.sp-band a'), { deltaY: 3, deltaMode: 1 });
    expect(by).toHaveBeenLastCalledWith(0, 48);
    fireEvent.wheel($('.sp-band a'), { deltaY: 120, ctrlKey: true });
    expect(by).toHaveBeenCalledTimes(2);
    Reflect.deleteProperty(document, 'elementsFromPoint');
  });
});

it('marks a box as long as it scrolls', () => {
  render(<Stash />);
  const scrolls = () => 'scrolls' in $('.sp-view').dataset;
  jump(10);
  vi.advanceTimersByTime(500);
  jump(20);
  vi.advanceTimersByTime(500);
  expect(scrolls()).toBe(true);
  vi.advanceTimersByTime(500);
  expect(scrolls()).toBe(false);
});
