// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeTop, modalOpen } from '../../app/layers';
import { Menu, MenuItem, MenuLine } from '../Menu';
import { Sure, SureItem } from '../Sure';
import { Values } from '../Values';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
const focused = () => document.activeElement?.textContent;

describe('Menu', () => {
  const setup = () => {
    const run = vi.fn();
    render(
      <>
        <Menu label="More" button={(props) => <button {...props}>…</button>}>
          <MenuItem onSelect={() => run('copy')} hint="8 chars">
            Copy ID
          </MenuItem>
          <MenuItem disabled onSelect={() => run('never')}>
            Never
          </MenuItem>
          <MenuLine />
          <MenuItem on stays onSelect={() => run('wrap')}>
            Wrap
          </MenuItem>
          <SureItem onSure={() => run('delete')}>Delete</SureItem>
        </Menu>
        <button>Elsewhere</button>
      </>,
    );
    return { run, button: screen.getByRole('button', { name: 'More' }) };
  };

  it('walks with the arrows, closes with Esc and returns the focus', () => {
    const { button } = setup();
    button.focus();
    press('ArrowDown');
    expect(focused()).toBe('Copy ID8 chars');
    press('ArrowDown');
    expect(focused()).toBe('Wrap');
    press('End');
    expect(focused()).toBe('Delete');
    press('ArrowDown');
    expect(focused()).toBe('Copy ID8 chars');
    press('ArrowUp');
    expect(focused()).toBe('Delete');
    expect(modalOpen()).toBe(true);
    act(() => void closeTop(true));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(modalOpen()).toBe(false);
  });

  it('moves along when the window changes its size', () => {
    const { button } = setup();
    fireEvent.click(button);
    const at = vi.spyOn(button, 'getBoundingClientRect');
    const wrong = vi.fn();
    window.addEventListener('error', wrong);
    fireEvent(window, new Event('resize'));
    window.removeEventListener('error', wrong);
    expect(wrong).not.toHaveBeenCalled();
    expect(at).toHaveBeenCalled();
    fireEvent.scroll(screen.getByRole('menu'));
    expect(at).toHaveBeenCalledTimes(1);
  });

  it('closes after a choice, not after a switch', () => {
    const { run, button } = setup();
    fireEvent.click(button);
    const wrap = screen.getByRole('menuitemcheckbox', { name: 'Wrap', checked: true });
    fireEvent.click(wrap);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: /Copy ID/ }));
    expect(run.mock.calls).toEqual([['wrap'], ['copy']]);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('closes for a click outside and leaves the focus there', () => {
    const { button } = setup();
    fireEvent.click(button);
    const elsewhere = screen.getByText('Elsewhere');
    fireEvent.pointerDown(elsewhere);
    elsewhere.focus();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it.each([1, 1.4])('stays in the window at a zoom of %s', (zoom) => {
    // A browser that measures in pixels of the window and writes in those of the zoomed part.
    const [width, height] = [200, 900];
    Object.defineProperty(document.documentElement, 'clientWidth', {
      value: innerWidth,
      configurable: true,
    });
    const rect = (left: number, top: number, w: number, h: number) =>
      ({ left, top, width: w, height: h, right: left + w, bottom: top + h }) as DOMRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.getAttribute('role') !== 'menu') return rect(innerWidth - 40, 500, 30, 30);
      const { style } = this as HTMLElement;
      if (style.width !== 'auto') return rect(0, 0, width * zoom, height * zoom);
      return rect(0, 0, innerWidth - (parseFloat(style.left) || 0) * zoom, innerHeight);
    });
    const { button } = setup();
    fireEvent.click(button);
    const { style } = screen.getByRole('menu');
    const [left, top, most] = [style.left, style.top, style.maxHeight].map(
      (it) => parseFloat(it) * zoom,
    );
    expect(left! + width * zoom).toBeLessThanOrEqual(innerWidth - 8 + 0.01);
    expect(left).toBeGreaterThan(innerWidth - 40 - width * zoom);
    expect(top).toBeGreaterThanOrEqual(8);
    expect(top! + most!).toBeLessThanOrEqual(innerHeight);
    vi.restoreAllMocks();
  });

  it('asks before the item without a way back', () => {
    const { run, button } = setup();
    fireEvent.click(button);
    fireEvent.click(screen.getByText('Delete'));
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Click again to delete'));
    expect(run).toHaveBeenCalledWith('delete');
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

it('Sure forgets the first click after 5 s', () => {
  vi.useFakeTimers();
  const run = vi.fn();
  render(<Sure onSure={run}>Revoke</Sure>);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('button').className).toContain('sure');
  act(() => void vi.advanceTimersByTime(5100));
  fireEvent.click(screen.getByText('Revoke'));
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Click again to revoke'));
  expect(run).toHaveBeenCalledOnce();
});

it('Values says old and new in words too', () => {
  const values = [
    { label: 'Upload', old: '10 MB', now: '64 MB' },
    { label: 'Port', old: '', now: '8443' },
    { label: 'Host', old: 'caddy', now: '' },
  ];
  const { container } = render(<Values values={values} max={2} />);
  expect(container.textContent).toBe('Uploadwas 10 MBnow 64 MBPortnow 8443+1');
  // One from right to left must not turn the others around.
  const alone = [...container.querySelectorAll('bdi')].map((it) => it.textContent);
  expect(alone).toEqual(['Upload', '10 MB', '64 MB', 'Port', '8443']);
});
