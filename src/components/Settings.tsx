import { useState, useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { SettingsSection, LayoutMode, Stats, TagInfo } from '../types';
import { api } from '../api';
import { formatBytes, formatExportTimestamp, pluralize } from '../utils/format';
import ApiManager from './api/ApiManager';
import BackupSection from './settings/BackupSection';
import AutoCollapseCard from './settings/AutoCollapseCard';
import Spinner from './shared/Spinner';

// --- Welcome Section ---

const WELCOME_CARDS: {
  section: SettingsSection;
  title: string;
  description: string;
  color: string;
  icon: ReactNode;
}[] = [
  {
    section: 'general',
    title: 'General',
    description: 'Customize application preferences and default layout.',
    color: 'var(--accent-orange)',
    icon: (
      <svg
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <line x1="4" x2="4" y1="21" y2="14" />
        <line x1="4" x2="4" y1="10" y2="3" />
        <line x1="12" x2="12" y1="21" y2="12" />
        <line x1="12" x2="12" y1="8" y2="3" />
        <line x1="20" x2="20" y1="21" y2="16" />
        <line x1="20" x2="20" y1="12" y2="3" />
        <line x1="2" x2="6" y1="14" y2="14" />
        <line x1="10" x2="14" y1="8" y2="8" />
        <line x1="18" x2="22" y1="16" y2="16" />
      </svg>
    ),
  },
  {
    section: 'api',
    title: 'API & Tokens',
    description: 'Manage API tokens, REST API docs, and MCP configuration.',
    color: '#3bc9db',
    icon: (
      <svg
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m15 7-6.5 6.5a1.5 1.5 0 0 0 3 3L18 10" />
        <path d="m18 10 2-2a1.5 1.5 0 0 0-3-3l-2 2" />
        <path d="m8 16-1.5 1.5" />
        <path d="M2 2l4 4" />
      </svg>
    ),
  },
  {
    section: 'backup',
    title: 'GitHub Backup',
    description: 'Mirror stashes into a GitHub repository — scheduled, on change, or manually.',
    color: '#f783ac',
    icon: (
      <svg
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
        <path d="M12 12v9" />
        <path d="m16 16-4-4-4 4" />
      </svg>
    ),
  },
  {
    section: 'storage',
    title: 'Storage',
    description: 'Database statistics, languages, and tag overview.',
    color: '#b197fc',
    icon: (
      <svg
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <ellipse cx="12" cy="5" rx="9" ry="3" />
        <path d="M3 5V19A9 3 0 0 0 21 19V5" />
        <path d="M3 12A9 3 0 0 0 21 12" />
      </svg>
    ),
  },
  {
    section: 'about',
    title: 'About',
    description: 'Application information, features, and tech stack.',
    color: 'var(--accent-green)',
    icon: (
      <svg
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="10" />
        <path d="M12 16v-4" />
        <path d="M12 8h.01" />
      </svg>
    ),
  },
];

interface WelcomeSectionProps {
  onNavigate: (section: SettingsSection) => void;
}

function WelcomeSection({ onNavigate }: WelcomeSectionProps) {
  const [stats, setStats] = useState<Stats | null>(null);
  // A failed stats fetch must not keep the green "System running normally"
  // banner — track it and degrade the status display instead.
  const [statsFailed, setStatsFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .getStats()
      .then((data) => {
        if (!cancelled) {
          setStats(data);
          setStatsFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) setStatsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="settings-section-content">
      <div className="settings-welcome-header">
        <div className="settings-welcome-icon">
          <svg
            aria-hidden="true"
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </div>
        <div>
          <h2 className="settings-welcome-title">Admin Dashboard</h2>
          <p className="settings-welcome-subtitle">
            Administration and configuration for ClawStash
          </p>
        </div>
      </div>

      {/* Degraded state uses inline overrides on the existing green classes —
          a gray, non-pulsing dot must not claim the system is healthy when
          the stats fetch failed. */}
      <div
        className="settings-welcome-status"
        style={
          statsFailed
            ? {
                background: 'rgba(139, 148, 158, 0.08)',
                borderColor: 'rgba(139, 148, 158, 0.25)',
                color: 'var(--text-muted)',
              }
            : undefined
        }
      >
        <span
          className="settings-welcome-status-dot"
          style={statsFailed ? { background: 'var(--text-muted)', animation: 'none' } : undefined}
        />
        <span>{statsFailed ? 'Status unavailable' : 'System running normally'}</span>
        {stats && (
          <span className="settings-welcome-status-stats">
            &mdash; {pluralize(stats.totalStashes, 'stash', 'stashes')},{' '}
            {pluralize(stats.totalFiles, 'file')}
          </span>
        )}
      </div>

      <div className="settings-welcome-grid">
        {WELCOME_CARDS.map((card) => (
          <button
            key={card.section}
            className="settings-welcome-card"
            style={{ '--card-accent': card.color } as React.CSSProperties}
            onClick={() => onNavigate(card.section)}
          >
            <div className="settings-welcome-card-icon" style={{ color: card.color }}>
              {card.icon}
            </div>
            <div className="settings-welcome-card-body">
              <h3>{card.title}</h3>
              <p>{card.description}</p>
            </div>
            <div className="settings-welcome-card-arrow">
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="currentColor"
              >
                <path d="M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06-1.06L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z" />
              </svg>
            </div>
          </button>
        ))}
      </div>

      <div className="settings-welcome-hint">
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 16v-4" />
          <path d="M12 8h.01" />
        </svg>
        <span>
          ClawStash is AI-optimized stash storage with REST API, MCP support, and a web dashboard.
          Access is secured when <code>ADMIN_PASSWORD</code> is configured.
        </span>
      </div>
    </div>
  );
}

// --- SVG Icons ---

function SlidersIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="4" x2="4" y1="21" y2="14" />
      <line x1="4" x2="4" y1="10" y2="3" />
      <line x1="12" x2="12" y1="21" y2="12" />
      <line x1="12" x2="12" y1="8" y2="3" />
      <line x1="20" x2="20" y1="21" y2="16" />
      <line x1="20" x2="20" y1="12" y2="3" />
      <line x1="2" x2="6" y1="14" y2="14" />
      <line x1="10" x2="14" y1="8" y2="8" />
      <line x1="18" x2="22" y1="16" y2="16" />
    </svg>
  );
}

function DatabaseIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="12" cy="5" rx="9" ry="3" />
      <path d="M3 5V19A9 3 0 0 0 21 19V5" />
      <path d="M3 12A9 3 0 0 0 21 12" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

// --- Section: General ---

interface GeneralSectionProps {
  layout: LayoutMode;
  onLayoutChange: (mode: LayoutMode) => void;
}

function GeneralSection({ layout, onLayoutChange }: GeneralSectionProps) {
  return (
    <div className="settings-section-content">
      <div className="settings-section-title">
        <span className="settings-section-title-icon">
          <SlidersIcon />
        </span>
        <h2>General</h2>
      </div>
      <p className="settings-section-desc">Application preferences.</p>

      {/* Default Layout */}
      <div className="settings-card">
        <div className="settings-card-header">
          <h3>Default Layout</h3>
        </div>
        <p className="api-hint">Choose the default layout for the dashboard stash list.</p>
        <div className="settings-option-group">
          <button
            className={`settings-option-btn ${layout === 'grid' ? 'active' : ''}`}
            onClick={() => onLayoutChange('grid')}
            aria-pressed={layout === 'grid'}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M1 2.5A1.5 1.5 0 0 1 2.5 1h3A1.5 1.5 0 0 1 7 2.5v3A1.5 1.5 0 0 1 5.5 7h-3A1.5 1.5 0 0 1 1 5.5v-3zm8 0A1.5 1.5 0 0 1 10.5 1h3A1.5 1.5 0 0 1 15 2.5v3A1.5 1.5 0 0 1 13.5 7h-3A1.5 1.5 0 0 1 9 5.5v-3zm-8 8A1.5 1.5 0 0 1 2.5 9h3A1.5 1.5 0 0 1 7 10.5v3A1.5 1.5 0 0 1 5.5 15h-3A1.5 1.5 0 0 1 1 13.5v-3zm8 0A1.5 1.5 0 0 1 10.5 9h3a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 9 13.5v-3z" />
            </svg>
            Grid
          </button>
          <button
            className={`settings-option-btn ${layout === 'list' ? 'active' : ''}`}
            onClick={() => onLayoutChange('list')}
            aria-pressed={layout === 'list'}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M2 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm3.75-1.5a.75.75 0 0 0 0 1.5h8.5a.75.75 0 0 0 0-1.5h-8.5zm0 5a.75.75 0 0 0 0 1.5h8.5a.75.75 0 0 0 0-1.5h-8.5zm0 5a.75.75 0 0 0 0 1.5h8.5a.75.75 0 0 0 0-1.5h-8.5zM3 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm-1 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2z" />
            </svg>
            List
          </button>
        </div>
      </div>

      <AutoCollapseCard />
    </div>
  );
}

// --- Section: Storage ---

/**
 * Tag count from which the Storage tag cloud grows its own search field. Below
 * it the whole cloud fits on screen and the extra input would be noise.
 */
const TAG_FILTER_THRESHOLD = 10;

interface StorageSectionProps {
  /**
   * Apply a tag filter to the dashboard and navigate there. Optional so the
   * section still renders (with an inert tag cloud) if a future caller omits
   * it — the same shape `GraphViewer` already uses.
   */
  onFilterTag?: (tag: string) => void;
  /**
   * Called once an import has replaced the data on the server, so the parent
   * can refetch what it holds outside this section (stash list, tag list).
   */
  onDataImported?: () => void;
}

function StorageSection({ onFilterTag, onDataImported }: StorageSectionProps) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [tags, setTags] = useState<TagInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  // Export gets its own result/error pair. A successful export used to report
  // nothing at all — the browser's download shelf was the only signal, and it
  // is hidden on most setups — while a failed one was rendered through the
  // IMPORT error slot, so "Import failed" appeared for an export nobody ran.
  const [exportResult, setExportResult] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  // True after a failed stats/tags load. Without it the section fell through to
  // "No storage data available." — the same misleading empty state the
  // dashboard already replaced with an error + retry (see Dashboard loadError).
  const [loadFailed, setLoadFailed] = useState(false);
  // Bumped by the Retry button to re-run the load effect.
  const [reloadKey, setReloadKey] = useState(0);
  // Substring filter over the tag cloud below. The cloud renders every tag in
  // the database, ordered by usage count, so on an instance with many tags a
  // specific one could only be found by eye — while the sidebar's tag filter
  // has offered "Search tags..." all along.
  const [tagQuery, setTagQuery] = useState('');

  const visibleTags = useMemo(() => {
    const needle = tagQuery.trim().toLowerCase();
    if (!needle) return tags;
    return tags.filter((t) => t.tag.toLowerCase().includes(needle));
  }, [tags, tagQuery]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const [statsData, tagsData] = await Promise.all([api.getStats(), api.getTags()]);
        if (!cancelled) {
          setStats(statsData);
          setTags(tagsData);
          setLoadFailed(false);
        }
      } catch (err) {
        console.error('Failed to load storage stats:', err);
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // The import file picker is hidden and opened from a real <button> — see the
  // Import Data control below for why a <label> wrapper is not enough.
  const importInputRef = useRef<HTMLInputElement>(null);

  // Tracks whether the storage section is still mounted, so async ops launched
  // from event handlers don't trigger setState-after-unmount warnings if the
  // user navigates away mid-import / mid-export.
  const sectionMountedRef = useRef(true);
  useEffect(() => {
    sectionMountedRef.current = true;
    return () => {
      sectionMountedRef.current = false;
    };
  }, []);

  const handleExport = async () => {
    setExporting(true);
    setImportResult(null);
    setImportError(null);
    setExportResult(null);
    setExportError(null);
    try {
      const blob = await api.exportData();
      const filename = `clawstash-export-${formatExportTimestamp()}.zip`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (sectionMountedRef.current) {
        setExportResult(`Export downloaded: ${filename} (${formatBytes(blob.size)}).`);
      }
    } catch (err) {
      if (sectionMountedRef.current) {
        setExportError(err instanceof Error ? err.message : 'Export failed');
      }
    } finally {
      if (sectionMountedRef.current) setExporting(false);
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    // Name the blast radius. The old prompt said "ALL existing stash data"
    // without saying how much that is, so the one irreversible action in the
    // app was confirmed blind — and it never mentioned that an export taken
    // first is the only way back.
    const atRisk = stats
      ? `${pluralize(stats.totalStashes, 'stash', 'stashes')} and ${pluralize(stats.totalFiles, 'file')} (${formatBytes(stats.totalBytes)})`
      : 'all existing stash data';
    if (
      !confirm(
        `Import "${file.name}"?\n\n` +
          `This REPLACES ${atRisk}. The replaced data cannot be recovered unless you exported it first.`,
      )
    )
      return;

    setImporting(true);
    setImportResult(null);
    setImportError(null);
    setExportResult(null);
    setExportError(null);
    try {
      const result = await api.importData(file);
      // Before the mount check: the server's data is replaced whether or not
      // the user is still on this section, and the app's own stash and tag
      // lists still describe the data that is gone.
      onDataImported?.();
      if (!sectionMountedRef.current) return;
      setImportResult(
        `Import successful: ${result.imported.stashes} stashes, ${result.imported.files} files, ${result.imported.versions} versions imported.`,
      );
      // Reload stats
      const [statsData, tagsData] = await Promise.all([api.getStats(), api.getTags()]);
      if (!sectionMountedRef.current) return;
      setStats(statsData);
      setTags(tagsData);
    } catch (err) {
      if (sectionMountedRef.current) {
        setImportError(err instanceof Error ? err.message : 'Import failed');
      }
    } finally {
      if (sectionMountedRef.current) setImporting(false);
    }
  };

  if (loading) {
    return (
      <div className="settings-section-content">
        {/* The spinner is aria-hidden, so without a live region the wait is
            silent for screen readers. */}
        <div className="api-loading" role="status" aria-live="polite">
          <Spinner /> Loading storage info...
        </div>
      </div>
    );
  }

  return (
    <div className="settings-section-content">
      <div className="settings-section-title">
        <span className="settings-section-title-icon">
          <DatabaseIcon />
        </span>
        <h2>Storage</h2>
      </div>
      <p className="settings-section-desc">Database statistics and storage overview.</p>

      {stats && (
        <>
          {/* Stats Overview */}
          <div className="settings-card">
            <div className="settings-card-header">
              <h3>Overview</h3>
            </div>
            <div className="settings-stats-grid">
              <div className="settings-stat-item">
                <div className="settings-stat-value">{stats.totalStashes}</div>
                <div className="settings-stat-label">Total Stashes</div>
              </div>
              <div className="settings-stat-item">
                <div className="settings-stat-value">{stats.totalFiles}</div>
                <div className="settings-stat-label">Total Files</div>
              </div>
              <div className="settings-stat-item">
                <div className="settings-stat-value">{formatBytes(stats.totalBytes)}</div>
                <div className="settings-stat-label">Total Size</div>
              </div>
            </div>
          </div>

          {/* Top Languages */}
          {stats.topLanguages.length > 0 && (
            <div className="settings-card">
              <div className="settings-card-header">
                <h3>Top Languages</h3>
              </div>
              <div className="settings-lang-list">
                {stats.topLanguages.map((lang) => (
                  <div key={lang.language} className="settings-lang-item">
                    <span className="settings-lang-name">{lang.language || 'Unknown'}</span>
                    <div className="settings-lang-bar-bg">
                      <div
                        className="settings-lang-bar"
                        style={{ width: `${Math.max(4, (lang.count / stats.totalFiles) * 100)}%` }}
                      />
                    </div>
                    <span className="settings-lang-count">{lang.count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tags */}
          {tags.length > 0 && (
            <div className="settings-card">
              <div className="settings-card-header">
                <h3>Tags ({tags.length})</h3>
              </div>
              {onFilterTag && (
                <p className="api-hint">Select a tag to browse its stashes on the dashboard.</p>
              )}
              {/* Only worth the extra control once scanning the cloud by eye
                  actually costs something — same "don't add chrome to a short
                  list" rule the sidebar tag filter applies at its own
                  threshold. */}
              {tags.length > TAG_FILTER_THRESHOLD && (
                <div className="settings-tag-filter">
                  <input
                    type="text"
                    className="form-input settings-tag-filter-input"
                    placeholder="Search tags..."
                    value={tagQuery}
                    onChange={(e) => setTagQuery(e.target.value)}
                    aria-label="Search tags"
                    // The browser's own autofill list would cover the cloud.
                    autoComplete="off"
                  />
                  {/* Says how much of the cloud is currently hidden, so a
                      filtered view never reads as the whole tag list. */}
                  <span className="settings-tag-filter-count" role="status" aria-live="polite">
                    {tagQuery.trim()
                      ? `${visibleTags.length} of ${tags.length} tags`
                      : `${tags.length} tags`}
                  </span>
                </div>
              )}
              {/* Tags look identical to the ones on stash cards, in the sidebar
                  and in the viewer — all of which filter the dashboard when
                  clicked. Here they were inert <span>s, so the tag overview
                  dead-ended: users had to go back and re-find the tag in the
                  sidebar dropdown. With a handler they become real buttons
                  (keyboard reachable); without one they stay plain text. */}
              <div className="settings-tags-cloud">
                {visibleTags.map((t) =>
                  onFilterTag ? (
                    <button
                      key={t.tag}
                      type="button"
                      className="settings-tag settings-tag-action"
                      onClick={() => onFilterTag(t.tag)}
                      title={`Show the ${pluralize(t.count, 'stash', 'stashes')} tagged "${t.tag}"`}
                      // Starts with the visible "tag count" (WCAG 2.5.3) and
                      // says what the count is — the old "Filter stashes by tag
                      // X" replaced the count for screen readers (WCAG 1.3.1).
                      aria-label={`${t.tag} ${pluralize(t.count, 'stash', 'stashes')}: filter stashes by this tag`}
                    >
                      {t.tag} <span className="settings-tag-count">{t.count}</span>
                    </button>
                  ) : (
                    <span key={t.tag} className="settings-tag">
                      {t.tag} <span className="settings-tag-count">{t.count}</span>
                    </span>
                  ),
                )}
              </div>
              {/* An empty cloud would otherwise read as "this instance has no
                  tags" — name the filter as the reason and offer the way back. */}
              {visibleTags.length === 0 && (
                <div className="settings-tag-filter-empty">
                  <span>No tags match &ldquo;{tagQuery.trim()}&rdquo;.</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setTagQuery('')}
                  >
                    Clear filter
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Data Export / Import */}
      <div className="settings-card">
        <div className="settings-card-header">
          <h3>Data Export / Import</h3>
        </div>
        <p className="api-hint">
          Export all stash data as a ZIP archive or import a previously exported ZIP to restore
          data. Import will <strong>replace all existing data</strong>.
        </p>

        <div className="settings-export-import-actions">
          <button
            className="settings-option-btn active"
            onClick={handleExport}
            disabled={exporting || importing}
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" x2="12" y1="15" y2="3" />
            </svg>
            {exporting ? 'Exporting…' : 'Export Data'}
          </button>

          {/* A real <button>, not a <label> wrapping the file input: the input
              has to stay `display: none` (a styled picker is not themable), and
              a display:none input is removed from the tab order — so the whole
              Import control used to be unreachable without a pointer (WCAG
              2.1.1). Same hidden-input + button pattern the stash editor's file
              import already uses. */}
          <button
            type="button"
            className={`settings-option-btn${importing ? ' active' : ''}`}
            style={{ cursor: importing ? 'wait' : 'pointer' }}
            onClick={() => importInputRef.current?.click()}
            disabled={exporting || importing}
            aria-busy={importing || undefined}
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" x2="12" y1="3" y2="15" />
            </svg>
            {importing ? 'Importing…' : 'Import Data'}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".zip"
            onChange={handleImport}
            disabled={exporting || importing}
            style={{ display: 'none' }}
            tabIndex={-1}
            aria-hidden="true"
          />
        </div>

        {exportResult && (
          <div role="status" className="settings-import-success">
            {exportResult}
          </div>
        )}
        {exportError && (
          <div role="alert" className="settings-import-error">
            Export failed: {exportError}
          </div>
        )}
        {importResult && (
          <div role="status" className="settings-import-success">
            {importResult}
          </div>
        )}
        {importError && (
          <div role="alert" className="settings-import-error">
            {importError}
          </div>
        )}
      </div>

      {!stats && loadFailed && (
        // Honest failure state: "No storage data available." reads like an
        // empty database, so a failed fetch used to look like a valid result.
        <div className="settings-card">
          <div role="alert" className="settings-import-error">
            Failed to load storage statistics. Check your connection and try again.
          </div>
          <div className="settings-export-import-actions">
            {/* No own busy label: the retry flips `loading`, and the early
                return above swaps the whole section for the load spinner. */}
            <button className="settings-option-btn" onClick={() => setReloadKey((k) => k + 1)}>
              Retry
            </button>
          </div>
        </div>
      )}

      {!stats && !loadFailed && (
        <div className="settings-card">
          <p className="api-hint">No storage data available.</p>
        </div>
      )}
    </div>
  );
}

// --- Section: About ---

function AboutSection() {
  return (
    <div className="settings-section-content">
      <div className="settings-section-title">
        <span className="settings-section-title-icon">
          <InfoIcon />
        </span>
        <h2>About</h2>
      </div>
      <p className="settings-section-desc">Application information.</p>

      <div className="settings-card">
        <div className="settings-about-header">
          <span className="settings-about-logo">CS</span>
          <div>
            <h3>ClawStash</h3>
            <p className="api-hint" style={{ marginBottom: 0 }}>
              AI-optimized Stash Storage System
            </p>
          </div>
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-header">
          <h3>Features</h3>
        </div>
        <ul className="settings-feature-list">
          <li>Text &amp; file storage with multi-file support</li>
          <li>REST API for programmatic access</li>
          <li>MCP Server for AI agent integration</li>
          <li>Web dashboard with dark theme</li>
          <li>Tags and metadata for AI context</li>
          <li>Full-text search across names, filenames and content</li>
          <li>Access logging per API, MCP and UI</li>
          <li>API token management with scopes</li>
          <li>Password-based login with session management</li>
        </ul>
      </div>

      <div className="settings-card">
        <div className="settings-card-header">
          <h3>Tech Stack</h3>
        </div>
        <div className="settings-tech-grid">
          <div className="settings-tech-item">
            <span className="settings-tech-label">Frontend</span>
            <span className="settings-tech-value">React 19, Next.js 16</span>
          </div>
          <div className="settings-tech-item">
            <span className="settings-tech-label">Backend</span>
            <span className="settings-tech-value">Next.js 16, Node.js</span>
          </div>
          <div className="settings-tech-item">
            <span className="settings-tech-label">Database</span>
            <span className="settings-tech-value">SQLite (better-sqlite3)</span>
          </div>
          <div className="settings-tech-item">
            <span className="settings-tech-label">MCP</span>
            <span className="settings-tech-value">@modelcontextprotocol/sdk</span>
          </div>
          <div className="settings-tech-item">
            <span className="settings-tech-label">Language</span>
            <span className="settings-tech-value">TypeScript</span>
          </div>
          <div className="settings-tech-item">
            <span className="settings-tech-label">Validation</span>
            <span className="settings-tech-value">Zod</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// --- Main Settings Component ---

interface Props {
  activeSection: SettingsSection;
  layout: LayoutMode;
  onLayoutChange: (mode: LayoutMode) => void;
  onSettingsSection: (section: SettingsSection) => void;
  /** Apply a tag filter and leave settings for the dashboard. */
  onFilterTag?: (tag: string) => void;
  /** A data import replaced every stash — refetch the app-level lists. */
  onDataImported?: () => void;
}

// Every other top-level view (Dashboard, API Documentation) starts with a
// visible <h1>, but these settings sections previously started at <h2> with
// no <h1> anywhere in the tree — a missing top-level heading for screen
// reader / assistive-tech navigation. 'api' is excluded: ApiManager renders
// its own visible <h1> ("API Documentation"), so adding one here would
// duplicate it.
const SETTINGS_SECTION_TITLES: Record<SettingsSection, string> = {
  welcome: 'Admin Dashboard',
  general: 'General',
  api: 'API Documentation',
  backup: 'GitHub Backup',
  storage: 'Storage',
  about: 'About',
};

// Sections that hold input the user has not submitted yet (token form and the
// one-time token reveal, backup target form and a running device-flow poll).
// Once opened they stay mounted and are only hidden while another section is
// active, so switching sections no longer discards that input — the same
// hidden-not-unmounted pattern BackupSection uses for its own sub-tabs. The
// rest still remount, so Storage refetches its stats on every visit.
const KEEP_MOUNTED_SECTIONS: ReadonlySet<SettingsSection> = new Set(['api', 'backup']);

export default function Settings({
  activeSection,
  layout,
  onLayoutChange,
  onSettingsSection,
  onFilterTag,
  onDataImported,
}: Props) {
  const [openedSections, setOpenedSections] = useState<ReadonlySet<SettingsSection>>(
    () => new Set([activeSection]),
  );
  // Render-phase update (React's "adjust state when a prop changes" pattern):
  // the panel mounts in the same render that first shows it.
  if (KEEP_MOUNTED_SECTIONS.has(activeSection) && !openedSections.has(activeSection)) {
    setOpenedSections(new Set([...openedSections, activeSection]));
  }
  const keepMounted = (section: SettingsSection) =>
    activeSection === section || openedSections.has(section);

  return (
    <div className="settings">
      {/*
        Visually-hidden heading restoring a proper <h1> landmark without
        changing any visible heading or its CSS — several of the visible
        h2/h3 below are styled via tag-selector rules (e.g.
        `.settings-section-title h2`), so renumbering them would need a much
        larger CSS pass. This is purely additive for assistive tech.
      */}
      {activeSection !== 'api' && (
        <h1 className="sr-only">{SETTINGS_SECTION_TITLES[activeSection]}</h1>
      )}
      {activeSection === 'welcome' && <WelcomeSection onNavigate={onSettingsSection} />}
      {activeSection === 'general' && (
        <GeneralSection layout={layout} onLayoutChange={onLayoutChange} />
      )}
      {keepMounted('api') && (
        <div hidden={activeSection !== 'api'}>
          <ApiManager embedded />
        </div>
      )}
      {keepMounted('backup') && (
        <div hidden={activeSection !== 'backup'}>
          <BackupSection />
        </div>
      )}
      {activeSection === 'storage' && (
        <StorageSection onFilterTag={onFilterTag} onDataImported={onDataImported} />
      )}
      {activeSection === 'about' && <AboutSection />}
    </div>
  );
}
