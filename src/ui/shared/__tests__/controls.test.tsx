// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeTop, modalOpen } from '../../app/layers';
import { Menu, MenuItem, MenuLine } from '../Menu';
import { Stepper } from '../Stepper';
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

it('Stepper walks along its steps and stops at the ends', () => {
  const change = vi.fn();
  const draw = (value: number) => (
    <Stepper label="Every" value={value} steps={[1, 6, 24]} onChange={change} />
  );
  const { rerender } = render(draw(6));
  const [less, more] = ['Less: Every', 'More: Every'].map((name) =>
    screen.getByRole('button', { name }),
  );
  fireEvent.click(less!);
  fireEvent.click(more!);
  rerender(draw(24));
  fireEvent.click(more!);
  expect(more!.getAttribute('aria-disabled')).toBe('true');
  // Not one of the steps: the neighbours, not the start.
  rerender(draw(12));
  fireEvent.click(less!);
  fireEvent.click(more!);
  expect(change.mock.calls).toEqual([[1], [24], [6], [24]]);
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
