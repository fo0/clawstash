// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { keepFocus } from '../keepFocus';

afterEach(cleanup);

function Page({ children, below }: { children: ReactNode; below?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => keepFocus(root.current!), []);
  return (
    <div ref={root}>
      <main>
        <h1 tabIndex={-1}>Screen</h1>
        {children}
      </main>
      {below}
    </div>
  );
}
const button = (name: string) => screen.getByRole('button', { name });
const now = () => document.activeElement;
/** Longer than the frames it waits for whoever sets the focus itself. */
const settled = () => new Promise((done) => setTimeout(done, 80));

describe('the focus of an element that goes away', () => {
  it('goes to its replacement', async () => {
    const { rerender } = render(
      <Page>
        <p key="a">
          <button data-focus="View table">old</button>
        </p>
      </Page>,
    );
    button('old').focus();
    rerender(
      <Page>
        <p key="b">
          <button data-focus="View table">new</button>
        </p>
      </Page>,
    );
    await settled();
    expect(now()).toBe(button('new'));
  });

  it('is kept for what had it before this began', async () => {
    document.body.innerHTML =
      '<div><main><h1 tabindex="-1">Screen</h1><button>first</button></main></div>';
    button('first').focus();
    const stop = keepFocus(document.querySelector('div')!);
    button('first').remove();
    await settled();
    expect(now()?.textContent).toBe('Screen');
    stop();
    document.body.replaceChildren();
  });

  it('goes to the nearest container, which stays out of the Tab order', async () => {
    const form = (more: ReactNode) => (
      <Page>
        <section aria-label="Backup">
          <div>{more}</div>
          <button>Other</button>
        </section>
      </Page>
    );
    const { rerender } = render(form(<button>Cancel</button>));
    button('Cancel').focus();
    rerender(form(null));
    await settled();
    const section = screen.getByRole('region', { name: 'Backup' });
    expect(now()).toBe(section);
    button('Other').focus();
    expect(section.hasAttribute('tabindex')).toBe(false);
  });

  it('counts a switched off button as gone', async () => {
    const page = (disabled: boolean) => (
      <Page>
        <button disabled={disabled}>Archive</button>
      </Page>
    );
    const { rerender } = render(page(false));
    button('Archive').focus();
    rerender(page(true));
    await settled();
    expect(now()).toBe(screen.getByRole('heading'));
  });

  it('goes back into the screen from a notice', async () => {
    const page = (notice: ReactNode) => (
      <Page below={notice}>
        <button>Row</button>
      </Page>
    );
    const { rerender } = render(page(<button>Undo</button>));
    button('Row').focus();
    button('Undo').focus();
    rerender(page(null));
    await settled();
    expect(now()).toBe(button('Row'));
  });

  it('is not taken from whoever sets it, nor put back after the reader left', async () => {
    const page = (first: boolean) => (
      <Page>
        {first && <button>First</button>}
        <button>Second</button>
      </Page>
    );
    const { rerender } = render(page(true));
    button('First').focus();
    rerender(page(false));
    button('Second').focus();
    await settled();
    expect(now()).toBe(button('Second'));

    button('Second').blur();
    await settled();
    fireEvent.pointerDown(document.body);
    rerender(page(true));
    await settled();
    expect(now()).toBe(document.body);
  });
});
