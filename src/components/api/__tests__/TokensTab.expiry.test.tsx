// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import TokensTab from '../TokensTab';
import { TOKEN_EXPIRY_OPTIONS } from '../api-data';
import { api } from '../../../api';
import { CreateTokenSchema } from '../../../server/validation';

// Optional token lifetime (#819): the create form offers it as chips with
// "Never" preselected, and each row of the list says when the token expires.
vi.mock('../../../api', () => ({
  api: {
    listTokens: vi.fn(),
    createToken: vi.fn(),
    deleteToken: vi.fn(),
  },
}));

const mockedApi = vi.mocked(api);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderTab() {
  render(<TokensTab baseUrl="https://stash.example.com" openApiJson="{}" mcpSpec="{}" />);
}

const created = {
  id: 'tok_new',
  token: 'cs_' + 'ab'.repeat(24),
  label: '',
  scopes: ['read' as const],
  expiresAt: null,
};

const DAY_MS = 24 * 60 * 60 * 1000;

describe('TokensTab token expiry', () => {
  it('offers only lifetimes the server accepts', () => {
    for (const option of TOKEN_EXPIRY_OPTIONS) {
      expect(CreateTokenSchema.safeParse({ expiresInDays: option.days }).success).toBe(true);
    }
  });

  it('creates a never-expiring token unless a lifetime is picked', async () => {
    mockedApi.listTokens.mockResolvedValue({ tokens: [] });
    mockedApi.createToken.mockResolvedValue(created);
    renderTab();

    const group = await screen.findByRole('group', { name: 'Expires' });
    expect(group).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Never' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /Create Token/ }));
    await waitFor(() => expect(mockedApi.createToken).toHaveBeenCalledTimes(1));
    expect(mockedApi.createToken).toHaveBeenLastCalledWith('', ['read'], null);
  });

  it('sends the picked lifetime and falls back to "Never" for the next token', async () => {
    mockedApi.listTokens.mockResolvedValue({ tokens: [] });
    mockedApi.createToken.mockResolvedValue({ ...created, expiresAt: '2027-03-10T12:00:00.000Z' });
    renderTab();

    const ninety = await screen.findByRole('button', { name: '90 days' });
    fireEvent.click(ninety);
    expect(ninety.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Never' }).getAttribute('aria-pressed')).toBe(
      'false',
    );

    fireEvent.click(screen.getByRole('button', { name: /Create Token/ }));
    await waitFor(() => expect(mockedApi.createToken).toHaveBeenCalledTimes(1));
    expect(mockedApi.createToken).toHaveBeenLastCalledWith('', ['read'], 90);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Never' }).getAttribute('aria-pressed')).toBe(
        'true',
      ),
    );
  });

  it('shows per token whether and when it expires, and marks an expired one', async () => {
    const future = new Date(Date.now() + 30 * DAY_MS).toISOString();
    const past = new Date(Date.now() - DAY_MS).toISOString();
    mockedApi.listTokens.mockResolvedValue({
      tokens: [
        {
          id: 'a',
          label: 'Forever',
          tokenPrefix: 'cs_aaaa',
          scopes: ['read'],
          createdAt: past,
          expiresAt: null,
        },
        {
          id: 'b',
          label: 'Fresh',
          tokenPrefix: 'cs_bbbb',
          scopes: ['read'],
          createdAt: past,
          expiresAt: future,
        },
        {
          id: 'c',
          label: 'Stale',
          tokenPrefix: 'cs_cccc',
          scopes: ['read'],
          createdAt: past,
          expiresAt: past,
        },
      ],
    });
    renderTab();

    const meta = (label: string) =>
      screen.getByText(label).closest('.api-token-info')?.querySelector('.api-token-meta');

    await screen.findByText('Forever');
    expect(meta('Forever')?.textContent).toMatch(/Expires: never$/);
    expect(meta('Fresh')?.textContent).toMatch(/Expires: \d/);
    expect(meta('Fresh')?.querySelector('.api-token-expired')).toBeNull();
    expect(meta('Stale')?.querySelector('.api-token-expired')?.textContent).toMatch(/^Expired: \d/);
  });
});
