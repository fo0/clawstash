// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { turnsBetween, usePinch } from '../usePinch';

const pinch = { onHold: vi.fn(), onTurn: vi.fn(), onLetGo: vi.fn() };
function Plane() {
  const plane = useRef<HTMLDivElement>(null);
  usePinch(plane, pinch);
  return (
    <div>
      <div ref={plane} data-testid="plane">
        <a href="/stash/m1">Sign</a>
      </div>
      <button>Outside</button>
    </div>
  );
}

type Point = [x: number, y: number, target?: Element];
let sign: Element;
/** `fingers` are those still down after it, as the browser counts them. */
const touch = (type: string, ...fingers: Point[]) => {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    touches: fingers.map(([clientX, clientY, target = sign]) => ({ clientX, clientY, target })),
  });
  sign.dispatchEvent(event);
  return event.defaultPrevented;
};
const turns = () => pinch.onTurn.mock.calls.reduce((sum, [by]) => sum + (by as number), 0);

beforeEach(() => {
  vi.clearAllMocks();
  sign = render(<Plane />).getByText('Sign');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('two fingers', () => {
  it('lead to a shorter time as they spread, and back as they come together', () => {
    touch('touchstart', [100, 100]);
    expect(touch('touchstart', [100, 100], [200, 100])).toBe(true);
    expect(pinch.onHold).toHaveBeenCalledTimes(1);
    expect(touch('touchmove', [80, 100], [240, 100])).toBe(true);
    expect(pinch.onTurn).toHaveBeenLastCalledWith(turnsBetween(100, 160), {
      ...{ clientX: 160, clientY: 100 },
    });
    touch('touchmove', [50, 100], [350, 100]);
    expect(turns()).toBeLessThan(-1);
    expect(turns()).toBeCloseTo(turnsBetween(100, 300));
    touch('touchmove', [100, 100], [200, 100]);
    expect(turns()).toBeCloseTo(0);
  });

  it('let go once one of them is gone, and no click follows for the other', () => {
    touch('touchstart', [100, 100], [200, 100]);
    touch('touchmove', [80, 100], [240, 100]);
    expect(touch('touchend', [80, 100])).toBe(true);
    expect(pinch.onLetGo).toHaveBeenCalledTimes(1);
    pinch.onTurn.mockClear();
    expect(touch('touchmove', [20, 100])).toBe(true);
    expect(pinch.onTurn).not.toHaveBeenCalled();
    expect(touch('touchend')).toBe(true);
    expect(pinch.onLetGo).toHaveBeenCalledTimes(1);
    // The next tap is one again.
    expect(touch('touchstart', [100, 100])).toBe(false);
    expect(touch('touchend')).toBe(false);
  });

  it('go on from where they are when one comes back', () => {
    touch('touchstart', [100, 100], [200, 100]);
    touch('touchend', [100, 100]);
    touch('touchstart', [100, 100], [400, 100]);
    expect(pinch.onHold).toHaveBeenCalledTimes(2);
    touch('touchmove', [100, 100], [400, 100]);
    expect(turns()).toBeCloseTo(0);
  });

  it('are none of ours beside the map or under an open menu', () => {
    const outside = document.querySelector('button')!;
    expect(touch('touchstart', [100, 100], [200, 600, outside])).toBe(false);
    const menu = document.createElement('div');
    menu.setAttribute('aria-modal', 'true');
    document.body.append(menu);
    expect(touch('touchstart', [100, 100], [200, 100])).toBe(false);
    menu.remove();
    expect(pinch.onHold).not.toHaveBeenCalled();
    expect(touch('touchstart', [100, 100], [200, 100])).toBe(true);
  });

  it('make an enlarged page small again, before anything else', () => {
    const viewport = Object.assign(new EventTarget(), { scale: 2 });
    vi.stubGlobal('visualViewport', viewport);
    cleanup();
    sign = render(<Plane />).getByText('Sign');
    const plane = sign.parentElement!;
    expect(plane.style.touchAction).toBe('auto');
    expect(touch('touchstart', [100, 100], [200, 100])).toBe(false);
    expect(touch('touchmove', [130, 100], [170, 100])).toBe(false);
    touch('touchend');
    viewport.scale = 1;
    viewport.dispatchEvent(new Event('resize'));
    expect(plane.style.touchAction).toBe('');
    expect(touch('touchstart', [100, 100], [200, 100])).toBe(true);
    expect(pinch.onHold).toHaveBeenCalledTimes(1);
  });

  it('let go when the browser takes them away or the map goes', () => {
    touch('touchstart', [100, 100], [200, 100]);
    touch('touchcancel');
    expect(pinch.onLetGo).toHaveBeenCalledTimes(1);
    touch('touchstart', [100, 100], [200, 100]);
    cleanup();
    expect(pinch.onLetGo).toHaveBeenCalledTimes(2);
  });
});

it('takes the zoom of Safari for two fingers only, not for a trackpad', () => {
  const gesture = () => {
    const event = new Event('gesturestart', { bubbles: true, cancelable: true });
    sign.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(gesture()).toBe(false);
  touch('touchstart', [100, 100], [200, 100]);
  expect(gesture()).toBe(true);
});

it('leaves alone what the browser already acts on', () => {
  touch('touchstart', [100, 100], [200, 100]);
  const event = Object.assign(new Event('touchmove', { bubbles: true }), {
    touches: [80, 240].map((clientX) => ({ clientX, clientY: 100, target: sign })),
  });
  const prevent = vi.spyOn(event, 'preventDefault');
  sign.dispatchEvent(event);
  expect(prevent).not.toHaveBeenCalled();
  expect(turns()).toBeCloseTo(turnsBetween(100, 160));
});

it('leaves one finger to the browser', () => {
  expect(touch('touchstart', [100, 100])).toBe(false);
  expect(touch('touchmove', [100, 160])).toBe(false);
  expect(touch('touchend')).toBe(false);
  expect(pinch.onTurn).not.toHaveBeenCalled();
});
