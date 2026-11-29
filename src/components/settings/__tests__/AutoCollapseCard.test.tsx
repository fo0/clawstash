// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AutoCollapseCard from '../AutoCollapseCard';
import Settings from '../../Settings';
import { AUTO_COLLAPSE_PREF_KEY } from '../../../utils/auto-collapse';

vi.mock('../../api/ApiManager', () => ({ default: () => null }));
vi.mock('../BackupSection', () => ({ default: () => null }));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const value = () => screen.getByTestId('auto-collapse-value').textContent;

describe('AutoCollapseCard', () => {
  it('starts at the 250-line default', () => {
    render(<AutoCollapseCard />);
    expect(value()).toBe('250 lines');
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('stages stepper changes and persists them only on Save', () => {
    render(<AutoCollapseCard />);
    fireEvent.click(screen.getByRole('button', { name: 'More lines' }));
    expect(value()).toBe('300 lines');
    expect(localStorage.getItem(AUTO_COLLAPSE_PREF_KEY)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(localStorage.getItem(AUTO_COLLAPSE_PREF_KEY)).toBe('300');
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('Cancel drops the draft', () => {
    render(<AutoCollapseCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Fewer lines' }));
    expect(value()).toBe('200 lines');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(value()).toBe('250 lines');
    expect(localStorage.getItem(AUTO_COLLAPSE_PREF_KEY)).toBeNull();
  });

  it('steps down to Off (0) and stops there', () => {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '50');
    render(<AutoCollapseCard />);
    const fewer = screen.getByRole('button', { name: 'Fewer lines' });
    fireEvent.click(fewer);
    expect(value()).toBe('Off');
    expect(fewer).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(localStorage.getItem(AUTO_COLLAPSE_PREF_KEY)).toBe('0');
  });

  it('reads a stored value back', () => {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '1000');
    render(<AutoCollapseCard />);
    expect(value()).toBe('1000 lines');
  });

  it('is part of Settings → General', () => {
    render(
      <Settings
        activeSection="general"
        layout="grid"
        onLayoutChange={vi.fn()}
        onSettingsSection={vi.fn()}
      />,
    );
    expect(screen.getByRole('group', { name: 'Auto-collapse Long Files' })).toBeTruthy();
  });
});
