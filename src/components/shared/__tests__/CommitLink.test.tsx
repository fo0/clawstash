// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import CommitLink from '../CommitLink';

const SHA = '0123456789abcdef0123456789abcdef01234567';
afterEach(cleanup);

it('links the short SHA to the commit, or shows it alone, or nothing', () => {
  const { rerender, container } = render(<CommitLink repoFullName="acme/notes" sha={SHA} />);
  const link = screen.getByRole<HTMLAnchorElement>('link');
  expect(link.href).toBe(`https://github.com/acme/notes/commit/${SHA}`);
  expect(link.rel).toBe('noopener noreferrer');
  expect(link.textContent).toBe('0123456');

  rerender(<CommitLink repoFullName={null} sha={SHA} />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(container.textContent).toBe('0123456');

  rerender(<CommitLink repoFullName="acme/notes" sha={null} />);
  expect(container.textContent).toBe('');
});
