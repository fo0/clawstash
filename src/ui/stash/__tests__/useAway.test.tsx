// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAway, useScrolls } from '../useAway';

const HEIGHT = 3000;

function Stash({ active = true, goal = 'a' }) {
  const sheet = useRef<HTMLDivElement>(null);
  useAway(sheet, active, goal);
  useScrolls(sheet, true);
  return (
    <main>
      <div ref={sheet}>
        <nav className="sp-list">
          <button>a file</button>
        </nav>
        <div className="sp-view" data-mode="roll" />
        <footer className="sp-foot">
          <button>Contents</button>
        </footer>
      </div>
      <nav className="sp-band">
        <a href="/stash/x">x</a>
      </nav>
    </main>
  );
}

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const away = () => 'away' in $('main').dataset;
/** How much of the edge is there; foot and band always agree. */
const there = () => {
  const [foot, band] = ['.sp-foot', '.sp-band'].map(
    (it) => $(it).style.getPropertyValue('--sp-there') || '1',
  );
  expect(band).toBe(foot);
  return Number(foot);
};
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

describe('the lower edge', () => {
  it('goes while one reads down and comes back as far as one scrolls up', () => {
    render(<Stash />);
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
    render(<Stash />);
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
    render(<Stash />);
    wheel(1000);
    wheel(800);
    expect([away(), there()]).toEqual([true, 0]);
    wheel(760);
    expect([away(), there()]).toEqual([false, 1]);
  });

  it('does not mind a few pixels, neither way', () => {
    render(<Stash />);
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
    render(<Stash />);
    wheel(500);
    wheel(HEIGHT - 800);
    expect(away()).toBe(false);
    wheel(HEIGHT - 800 - 100);
    wheel(HEIGHT - 800 - 50);
    expect(away()).toBe(false);
    wheel(1000);
    wheel(1100);
    expect(away()).toBe(true);
    jump(0);
    expect(away()).toBe(false);
  });

  it('stays when the app scrolls', () => {
    render(<Stash />);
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

  it('goes with the keys and with the bar as well', () => {
    render(<Stash />);
    fireEvent.keyDown(document.body, { key: 'PageDown' });
    jump(600);
    expect(away()).toBe(true);
    wheel(500);
    pointer('pointerdown', $('.sp-view'), { offsetX: 1004, clientY: 100 });
    vi.advanceTimersByTime(5000);
    jump(900);
    expect(away()).toBe(true);
  });

  it.each(['.sp-foot button', '.sp-band a'])('comes back when the focus goes to %s', (inside) => {
    render(<Stash />);
    wheel(500);
    $(inside).focus();
    expect(away()).toBe(false);
  });

  it('comes back when the pointer goes to the lowest strip, not when a finger scrolls there', () => {
    render(<Stash />);
    wheel(500);
    pointer('pointermove', $('.sp-view'), { clientY: innerHeight - 100 });
    pointer('pointermove', $('.sp-view'), { clientY: innerHeight - 20, pointerType: 'touch' });
    expect(away()).toBe(true);
    pointer('pointermove', $('.sp-view'), { clientY: innerHeight - 20 });
    expect(away()).toBe(false);
  });

  it('stays while a menu in it is open', () => {
    render(<Stash />);
    $('.sp-foot button').setAttribute('aria-expanded', 'true');
    wheel(500);
    expect([away(), there()]).toEqual([false, 1]);
    $('.sp-foot button').setAttribute('aria-expanded', 'false');
    wheel(600);
    expect(away()).toBe(true);
  });

  it('comes back after a tap in the lowest strip, not under the finger', () => {
    render(<Stash />);
    wheel(500);
    const at = { clientY: innerHeight - 20 };
    pointer('pointerdown', $('.sp-view'), { ...at, pointerType: 'touch' });
    expect(away()).toBe(true);
    pointer('click', $('.sp-view'), { ...at, detail: 1 });
    expect([away(), there()]).toEqual([false, 1]);
  });

  it('comes back for a finger over a report, which nobody hears of, not for one jump', () => {
    render(<Stash />);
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
    render(<Stash />);
    const button = $('.sp-foot button');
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

  it('is there for another file, tab or view, and where nothing scrolls', () => {
    const { rerender } = render(<Stash />);
    wheel(500);
    rerender(<Stash goal="b" />);
    expect(away()).toBe(false);
    wheel(700);
    expect(away()).toBe(true);
    rerender(<Stash goal="b" active={false} />);
    expect(away()).toBe(false);
    wheel(900);
    expect(away()).toBe(false);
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
