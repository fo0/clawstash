import { useState, useEffect, useMemo, useRef } from 'react';
import type { Stash, StashVersionListItem, StashVersion } from '../types';
import { api } from '../api';
import RelativeTime from './shared/RelativeTime';
import VersionDiff from './VersionDiff';
import { highlightCode, resolvePrismLanguage } from '../languages';
import { DELETE_CONFIRM_TIMEOUT_MS } from '../utils/constants';
import { useClipboard, useClipboardWithKey } from '../hooks/useClipboard';
import { downloadTextFile, versionedFilename } from '../utils/download';
import { downloadStashFile, fileDataSize } from '../utils/binary';
import { formatBytes } from '../utils/format';
import { isBinaryVersionFile } from './version-diff-utils';
import { buildAllFilesText, bundleFilename } from '../utils/stash-bundle';
import { CopyIcon, CheckIcon, XIcon, DownloadIcon } from './shared/icons';
import Spinner from './shared/Spinner';

interface Props {
  stashId: string;
  currentVersion: number;
  onRestore: (stash: Stash) => void;
}

type SubView = 'list' | 'detail' | 'diff';

/**
 * How many version rows the History tab asks for at a time. The tab used to
 * fetch and render the ENTIRE history in one go — up to `STASH_VERSION_LIMIT`
 * rows (200 by default, unbounded when it is set to `0`) — and presented the
 * result as if it were complete. Same page-size + "showing N" + "Show more"
 * shape the Access Log, the dashboard and the sidebar already use.
 */
const VERSION_PAGE_SIZE = 50;

export default function VersionHistory({ stashId, currentVersion, onRestore }: Props) {
  const [versions, setVersions] = useState<StashVersionListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [subView, setSubView] = useState<SubView>('list');
  const [selectedVersion, setSelectedVersion] = useState<StashVersion | null>(null);
  // Version number whose detail fetch is in flight, or null. Every View button
  // was disabled while loading with no indication of WHICH row was opening —
  // on a slow fetch the click read as "nothing happened".
  const [loadingVersion, setLoadingVersion] = useState<number | null>(null);
  const detailLoading = loadingVersion !== null;
  // Version number whose restore is in flight, or null. Was a plain boolean:
  // the detail view could say "Restoring..." because it shows one version, but
  // the list only knew "some restore is running" and left every row's button
  // disabled with unchanged text — a multi-second restore of a large stash read
  // as a dead click. Mirrors `loadingVersion` above.
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);
  const restoring = restoringVersion !== null;
  const [confirmRestore, setConfirmRestore] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped by the Retry button to re-run the load effect. Every other failing
  // fetch in the app (dashboard, storage stats, access log) offers a retry;
  // this one left the tab on a dead end until the user navigated away.
  const [reloadKey, setReloadKey] = useState(0);
  // How many rows the next fetch asks for. Raised one page at a time by the
  // "Show more" button below the list.
  const [limit, setLimit] = useState(VERSION_PAGE_SIZE);
  // The limit the rows currently on screen were fetched with. Kept separate
  // from `limit` so the footer describes the rendered list rather than the
  // request in flight — otherwise the footer (and the button under the
  // cursor) would vanish until the response landed.
  const [loadedLimit, setLoadedLimit] = useState(VERSION_PAGE_SIZE);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // View, Compare and Back each swap the sub-view they sit in, so the button
  // that was activated unmounts and focus would fall to <body> (WCAG 2.4.3).
  // Opening a sub-view focuses its Back button; going back focuses the list
  // control that opened it, found by its `data-focus-key`.
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const returnFocusKeyRef = useRef<string | null>(null);

  // Confluence-style inline comparison: "From" (older) and "To" (newer)
  const [compareFrom, setCompareFrom] = useState<number | null>(null);
  const [compareTo, setCompareTo] = useState<number | null>(null);
  const [diffData, setDiffData] = useState<{ v1: StashVersion; v2: StashVersion } | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);

  // Per-file copy feedback for the version-detail view, mirroring the copy
  // affordance the main StashViewer offers — keyed by filename so each file
  // button tracks its own "Copied!" state.
  const fileClipboard = useClipboardWithKey();
  // Whole-version bundle copy, the counterpart of the viewer's "Copy All".
  const bundleClipboard = useClipboard();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getVersions(stashId, limit)
      .then((v) => {
        if (cancelled) return;
        setVersions(v);
        setLoadedLimit(limit);
        // Auto-select the two most recent versions for quick comparison, but
        // keep a selection the user made as long as it is still on screen —
        // "Show more" re-runs this fetch and would otherwise silently throw
        // the chosen pair away.
        if (v.length >= 2) {
          const present = (n: number | null) => n !== null && v.some((x) => x.version === n);
          setCompareTo((prev) => (present(prev) ? prev : v[0].version));
          setCompareFrom((prev) => (present(prev) ? prev : v[1].version));
        }
      })
      .catch(() => {
        if (cancelled) return;
        setVersions([]);
        setError('Failed to load version history');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [stashId, currentVersion, reloadKey, limit]);

  const handleViewVersion = async (version: number) => {
    setLoadingVersion(version);
    try {
      const data = await api.getVersion(stashId, version);
      setSelectedVersion(data);
      returnFocusKeyRef.current = `view-${version}`;
      setSubView('detail');
      setError(null);
    } catch {
      setError('Failed to load version details');
    } finally {
      setLoadingVersion(null);
    }
  };

  const handleCompare = async () => {
    if (compareFrom === null || compareTo === null || compareFrom === compareTo) return;
    setDiffLoading(true);
    try {
      const data = await api.getVersionDiff(
        stashId,
        Math.min(compareFrom, compareTo),
        Math.max(compareFrom, compareTo),
      );
      setDiffData(data);
      returnFocusKeyRef.current = 'compare';
      setSubView('diff');
      setError(null);
    } catch {
      setError('Failed to compare versions');
    } finally {
      setDiffLoading(false);
    }
  };

  useEffect(() => {
    if (subView !== 'list') {
      backButtonRef.current?.focus();
      return;
    }
    const key = returnFocusKeyRef.current;
    if (key === null) return;
    returnFocusKeyRef.current = null;
    listRef.current?.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)?.focus();
  }, [subView]);

  // Cleanup confirm timer on unmount
  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    };
  }, []);

  const handleRestore = async (version: number) => {
    if (confirmRestore !== version) {
      setConfirmRestore(version);
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = setTimeout(
        () => setConfirmRestore(null),
        DELETE_CONFIRM_TIMEOUT_MS,
      );
      return;
    }
    setRestoringVersion(version);
    try {
      const stash = await api.restoreVersion(stashId, version);
      onRestore(stash);
    } catch {
      setError('Failed to restore version');
    } finally {
      setRestoringVersion(null);
      setConfirmRestore(null);
    }
  };

  // Clear error on navigation
  const handleBack = () => {
    setSubView('list');
    setSelectedVersion(null);
    setDiffData(null);
    setError(null);
  };

  // Handle "From" radio change: ensure From < To
  const handleFromChange = (version: number) => {
    setCompareFrom(version);
    // If From >= To, clear To
    if (compareTo !== null && version >= compareTo) {
      setCompareTo(null);
    }
  };

  // Handle "To" radio change: ensure To > From
  const handleToChange = (version: number) => {
    setCompareTo(version);
    // If To <= From, clear From
    if (compareFrom !== null && version <= compareFrom) {
      setCompareFrom(null);
    }
  };

  // Memoize the Prism-highlighted HTML per file of the opened version, keyed by
  // filename. Without this, every state-driven re-render of the detail view —
  // and `useClipboardWithKey` produces two per copy click — re-ran
  // `highlightCode` over every file in the version. Mirrors the same memo in
  // StashViewer, which already carries this cost note.
  const highlightedFiles = useMemo(
    () =>
      new Map(
        (selectedVersion?.files ?? [])
          // Base64 is never highlighted (or shown) — see the binary branch below.
          .filter((file) => !isBinaryVersionFile(file))
          .map((file) => [
            file.filename,
            highlightCode(file.content, resolvePrismLanguage(file.language, file.filename)),
          ]),
      ),
    [selectedVersion],
  );

  // Only the FIRST load (or a load after a failure) swaps the tab for the
  // spinner. Widening the list via "Show more" keeps the rows on screen and
  // marks the button busy instead, so the list does not flash away under the
  // cursor — same split the Access Log tab uses.
  if (loading && versions.length === 0)
    return (
      // The spinner itself is aria-hidden, so without a live region the wait
      // was silent for screen readers — the sibling tabs already announce it.
      <div className="loading" role="status" aria-live="polite">
        <Spinner /> Loading version history...
      </div>
    );

  if (error && versions.length === 0) {
    return (
      <div className="version-empty" role="alert" style={{ color: 'var(--text-danger, #f85149)' }}>
        <p>{error}</p>
        <button className="btn btn-sm btn-secondary" onClick={() => setReloadKey((k) => k + 1)}>
          Retry
        </button>
      </div>
    );
  }

  if (versions.length === 0) {
    return (
      <div className="version-empty">
        <svg
          aria-hidden="true"
          width="24"
          height="24"
          viewBox="0 0 16 16"
          fill="currentColor"
          style={{ marginBottom: 8 }}
        >
          <path d="M1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0ZM8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0Zm.5 4.75a.75.75 0 0 0-1.5 0v3.5a.75.75 0 0 0 .37.65l2.5 1.5a.75.75 0 1 0 .77-1.29L8.5 7.94Z" />
        </svg>
        <p>No version history available.</p>
      </div>
    );
  }

  // Shared error alert — rendered in both the list view and the version-detail
  // view (whose Restore button can fail too; previously the failure was
  // silent there because the alert only existed in the list return).
  const errorAlert = error ? (
    <div
      className="version-error"
      role="alert"
      style={{
        color: 'var(--text-danger, #f85149)',
        padding: '8px 12px',
        marginBottom: 8,
        background: 'rgba(248, 81, 73, 0.1)',
        borderRadius: 6,
        fontSize: 13,
      }}
    >
      {error}
    </div>
  ) : null;

  if (subView === 'detail' && selectedVersion) {
    // Named after the version's own stash name, with the version in it, so
    // several revisions land side by side in the download folder. Computed
    // once because the button both saves under it and names it in its tooltip.
    const versionBundleName = versionedFilename(
      bundleFilename({ id: stashId, name: selectedVersion.name }),
      selectedVersion.version,
    );
    return (
      <div className="version-detail">
        {errorAlert}
        {/* The copy buttons' fixed aria-labels never carry their "Copied!" /
            "Failed" text, so the result is announced here, as StashViewer
            does for its own copy buttons (WCAG 4.1.3). */}
        <div className="sr-only" role="status" aria-live="polite">
          {bundleClipboard.status === 'copied' && 'All files copied to clipboard'}
          {bundleClipboard.status === 'failed' && 'Copy failed'}
          {fileClipboard.copiedKey && 'File copied to clipboard'}
          {fileClipboard.failedKey && 'Copy failed'}
        </div>
        <div className="version-detail-header">
          <button ref={backButtonRef} className="btn btn-ghost btn-sm" onClick={handleBack}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <path d="M7.78 12.53a.75.75 0 0 1-1.06 0L2.47 8.28a.75.75 0 0 1 0-1.06l4.25-4.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042L4.81 7h7.44a.75.75 0 0 1 0 1.5H4.81l2.97 2.97a.75.75 0 0 1 0 1.06Z" />
            </svg>
            Back to versions
          </button>
          <span className="version-badge">v{selectedVersion.version}</span>
          <button
            className={`btn btn-sm ${confirmRestore === selectedVersion.version ? 'btn-danger' : 'btn-secondary'}`}
            onClick={() => handleRestore(selectedVersion.version)}
            disabled={restoring || selectedVersion.version === currentVersion}
            aria-busy={restoringVersion === selectedVersion.version || undefined}
            title={
              selectedVersion.version === currentVersion
                ? 'This is the current version'
                : 'Restore this version as the current state'
            }
          >
            {restoringVersion === selectedVersion.version
              ? 'Restoring...'
              : confirmRestore === selectedVersion.version
                ? 'Confirm Restore?'
                : 'Restore this version'}
          </button>
        </div>
        <div className="version-detail-meta">
          <span>
            <strong>Name:</strong> {selectedVersion.name || '(untitled)'}
          </span>
          <span>
            <strong>By:</strong> {selectedVersion.created_by || 'system'}
          </span>
          <span>
            <strong>Date:</strong> {new Date(selectedVersion.created_at).toLocaleString()}
          </span>
          {selectedVersion.tags.length > 0 && (
            <span>
              <strong>Tags:</strong> {selectedVersion.tags.join(', ')}
            </span>
          )}
        </div>
        {selectedVersion.description && (
          <p className="version-detail-desc">{selectedVersion.description}</p>
        )}
        {/* Whole-version bundle actions. The current version has offered
            "Copy All" and "Download all" since the viewer shipped; an older
            revision could only be taken one file at a time, and a burst of
            per-file downloads is throttled by most browsers. Same bundle
            format as the viewer (`buildAllFilesText`), and the version goes
            into the saved name so revisions land side by side. */}
        {selectedVersion.files.length > 1 && (
          <div className="version-files-toolbar">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => bundleClipboard.copy(buildAllFilesText(selectedVersion.files))}
              title={
                bundleClipboard.copied
                  ? 'Copied!'
                  : bundleClipboard.status === 'failed'
                    ? 'Copy failed'
                    : `Copy all ${selectedVersion.files.length} files of v${selectedVersion.version} to the clipboard`
              }
              aria-label={`Copy all files of version ${selectedVersion.version}`}
            >
              {bundleClipboard.copied ? (
                <>
                  <CheckIcon size={12} /> Copied!
                </>
              ) : bundleClipboard.status === 'failed' ? (
                <>
                  <XIcon size={12} /> Failed
                </>
              ) : (
                <>
                  <CopyIcon size={12} /> Copy all
                </>
              )}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() =>
                downloadTextFile(versionBundleName, buildAllFilesText(selectedVersion.files))
              }
              title={`Download all ${selectedVersion.files.length} files of v${selectedVersion.version} as one text file (${versionBundleName})`}
              aria-label={`Download all files of version ${selectedVersion.version} as one text file`}
            >
              <DownloadIcon size={12} /> Download all
            </button>
          </div>
        )}
        <div className="version-detail-files">
          {selectedVersion.files.map((file) => {
            const binary = isBinaryVersionFile(file);
            return (
              // Filename is unique per version (enforced by server validation),
              // so it's a stable React key. The previous `key={i}` would
              // confuse diffing if the version's file order ever changed.
              <div key={file.filename} className="viewer-file">
                <div className="file-header">
                  <span className="file-name">{file.filename}</span>
                  {file.language && !binary && <span className="lang-tag">{file.language}</span>}
                  {/* Copying base64 to the clipboard helps no one; Download
                      below hands back the original bytes. */}
                  {!binary && (
                    <button
                      className="btn btn-sm btn-ghost version-file-copy-btn"
                      onClick={() => fileClipboard.copy(file.filename, file.content)}
                      title={
                        fileClipboard.isCopied(file.filename)
                          ? 'Copied!'
                          : fileClipboard.isFailed(file.filename)
                            ? 'Copy failed'
                            : 'Copy file content to clipboard'
                      }
                      aria-label={`Copy content of ${file.filename}`}
                    >
                      {fileClipboard.isCopied(file.filename) ? (
                        <>
                          <CheckIcon size={12} /> Copied!
                        </>
                      ) : fileClipboard.isFailed(file.filename) ? (
                        <>
                          <XIcon size={12} /> Failed
                        </>
                      ) : (
                        <>
                          <CopyIcon size={12} /> Copy
                        </>
                      )}
                    </button>
                  )}
                  {/* The current version has offered Copy AND Download per
                      file since the viewer shipped; an older revision could
                      only be copied. The version number goes into the saved
                      name so several revisions of the same file land side by
                      side instead of overwriting each other. */}
                  <button
                    className="btn btn-sm btn-ghost version-file-download-btn"
                    // `downloadStashFile` decodes base64 back into the original
                    // bytes; text goes out exactly as before.
                    onClick={() =>
                      downloadStashFile({
                        ...file,
                        filename: versionedFilename(file.filename, selectedVersion.version),
                      })
                    }
                    title={`Download ${versionedFilename(file.filename, selectedVersion.version)}`}
                    aria-label={`Download ${file.filename} as of version ${selectedVersion.version}`}
                  >
                    <DownloadIcon size={12} /> Download
                  </button>
                </div>
                {binary ? (
                  <div className="version-file-binary">
                    Binary file ({formatBytes(fileDataSize(file))})
                  </div>
                ) : (
                  <pre className="file-content">
                    <code
                      dangerouslySetInnerHTML={{
                        __html: highlightedFiles.get(file.filename) ?? '',
                      }}
                    />
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (subView === 'diff' && diffData) {
    return (
      <div className="version-diff-view">
        <div className="version-detail-header">
          <button ref={backButtonRef} className="btn btn-ghost btn-sm" onClick={handleBack}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <path d="M7.78 12.53a.75.75 0 0 1-1.06 0L2.47 8.28a.75.75 0 0 1 0-1.06l4.25-4.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042L4.81 7h7.44a.75.75 0 0 1 0 1.5H4.81l2.97 2.97a.75.75 0 0 1 0 1.06Z" />
            </svg>
            Back to versions
          </button>
          <span className="version-badge">v{diffData.v1.version}</span>
          <span style={{ color: 'var(--text-muted)', margin: '0 4px' }}>&rarr;</span>
          <span className="version-badge">v{diffData.v2.version}</span>
        </div>
        <VersionDiff v1={diffData.v1} v2={diffData.v2} />
      </div>
    );
  }

  // Confluence-style list view with inline radio buttons
  const canCompare = compareFrom !== null && compareTo !== null && compareFrom !== compareTo;
  const hasMultipleVersions = versions.length >= 2;

  return (
    <div className="version-history" ref={listRef}>
      {errorAlert}
      {/* Compare action bar */}
      {hasMultipleVersions && (
        <div className="version-compare-bar">
          <button
            className="btn btn-sm btn-secondary"
            onClick={handleCompare}
            disabled={!canCompare || diffLoading}
            data-focus-key="compare"
          >
            {diffLoading ? (
              <>
                <Spinner size={12} /> Comparing...
              </>
            ) : (
              <>
                <svg
                  aria-hidden="true"
                  width="12"
                  height="12"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                >
                  <path d="M9.573.677A.25.25 0 0 1 10 .854V4.5h3.25a.75.75 0 0 1 0 1.5H9.25a.75.75 0 0 1-.75-.75V1.104l-5.427 5.15a.25.25 0 0 0 0 .362l5.427 5.15V8.25a.75.75 0 0 1 .75-.75h3.5a.75.75 0 0 1 0 1.5H10v3.646a.25.25 0 0 1-.427.177l-6.39-6.064a1.75 1.75 0 0 1 0-2.539l6.39-6.064Z" />
                </svg>
                Compare
              </>
            )}
          </button>
          <div className="version-compare-info">
            {canCompare ? (
              <span>
                Comparing <strong>v{compareFrom}</strong>{' '}
                <span className="version-compare-arrow">&rarr;</span> <strong>v{compareTo}</strong>
              </span>
            ) : (
              <span className="version-compare-hint">Select two versions to compare</span>
            )}
          </div>
        </div>
      )}

      {/* Version list with inline comparison radios */}
      <div className="version-list">
        {/* Table header for radio columns */}
        {hasMultipleVersions && (
          <div className="version-item version-list-header">
            <div className="version-radios">
              <span className="version-radio-label" title="Select the older version (From)">
                From
              </span>
              <span className="version-radio-label" title="Select the newer version (To)">
                To
              </span>
            </div>
            <div className="version-item-left">
              <span className="version-list-header-text">Version</span>
            </div>
            <div className="version-item-actions">
              <span className="version-list-header-text">Actions</span>
            </div>
          </div>
        )}

        {versions.map((v, index) => {
          const isCurrent = v.version === currentVersion;
          const isOldest = index === versions.length - 1; // oldest version (list is desc)
          const isNewest = index === 0; // newest version (list is desc)

          return (
            <div key={v.id} className={`version-item ${isCurrent ? 'version-current' : ''}`}>
              {/* Comparison radio buttons */}
              {hasMultipleVersions && (
                <div className="version-radios">
                  {/* "From" radio — disabled for the newest version (nothing newer to compare to) */}
                  <label className="version-radio" title={`Compare from v${v.version}`}>
                    <input
                      type="radio"
                      name="compare-from"
                      checked={compareFrom === v.version}
                      onChange={() => handleFromChange(v.version)}
                      disabled={isNewest || (compareTo !== null && v.version >= compareTo)}
                      aria-label={`Compare from version ${v.version}`}
                    />
                  </label>
                  {/* "To" radio — disabled for the oldest version (nothing older to compare from) */}
                  <label className="version-radio" title={`Compare to v${v.version}`}>
                    <input
                      type="radio"
                      name="compare-to"
                      checked={compareTo === v.version}
                      onChange={() => handleToChange(v.version)}
                      disabled={isOldest || (compareFrom !== null && v.version <= compareFrom)}
                      aria-label={`Compare to version ${v.version}`}
                    />
                  </label>
                </div>
              )}

              <div className="version-item-left">
                <span className="version-badge">v{v.version}</span>
                <div className="version-item-info">
                  <span className="version-item-name">
                    {v.name || '(untitled)'}
                    {isCurrent && <span className="version-current-tag">current</span>}
                  </span>
                  <span className="version-item-meta">
                    {v.created_by === 'current' ? 'live' : v.created_by || 'system'} &middot;{' '}
                    {/* Was a bare formatRelativeTime string: "3 days ago" with no
                        way to reach the exact timestamp. Choosing which snapshot
                        to restore is precisely when the absolute date matters,
                        and two snapshots taken the same day were
                        indistinguishable. <RelativeTime> is the same
                        hover-for-absolute / click-to-toggle affordance the stash
                        cards, the access log and the backup bar already use, and
                        it keeps the label fresh on a long-open tab. */}
                    <RelativeTime dateStr={v.created_at} /> &middot; {v.file_count} file
                    {v.file_count !== 1 ? 's' : ''}
                  </span>
                </div>
              </div>
              <div className="version-item-actions">
                <button
                  className="btn btn-sm btn-ghost"
                  onClick={() => handleViewVersion(v.version)}
                  disabled={detailLoading}
                  data-focus-key={`view-${v.version}`}
                  aria-busy={loadingVersion === v.version || undefined}
                  // Every row's button reads just "View" — a screen reader
                  // listing buttons heard the same word once per version.
                  // The name starts with the visible text (WCAG 2.5.3).
                  aria-label={
                    loadingVersion === v.version
                      ? `Opening version ${v.version}...`
                      : `View version ${v.version}`
                  }
                >
                  {loadingVersion === v.version ? (
                    <>
                      <Spinner size={12} /> Opening...
                    </>
                  ) : (
                    'View'
                  )}
                </button>
                {!isCurrent && (
                  <button
                    className={`btn btn-sm ${confirmRestore === v.version ? 'btn-danger' : 'btn-ghost'}`}
                    onClick={() => handleRestore(v.version)}
                    disabled={restoring}
                    aria-busy={restoringVersion === v.version || undefined}
                    // The button carried no title at all: a restore in flight
                    // disables every row, and neither the busy row nor the
                    // waiting ones said why.
                    title={
                      restoringVersion === v.version
                        ? `Restoring version ${v.version}...`
                        : restoring
                          ? `Restoring version ${restoringVersion} — please wait`
                          : confirmRestore === v.version
                            ? `Click again to restore version ${v.version} as the current state`
                            : `Restore version ${v.version} as the current state`
                    }
                    // Same gap as View: "Restore" / "Confirm?" named no
                    // version, so the armed button did not say what it was
                    // about to overwrite the current state with.
                    aria-label={
                      restoringVersion === v.version
                        ? `Restoring version ${v.version}...`
                        : confirmRestore === v.version
                          ? `Confirm restore of version ${v.version}`
                          : `Restore version ${v.version}`
                    }
                  >
                    {restoringVersion === v.version ? (
                      <>
                        <Spinner size={12} /> Restoring...
                      </>
                    ) : confirmRestore === v.version ? (
                      'Confirm?'
                    ) : (
                      'Restore'
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* A full page means older snapshots exist that are NOT on screen.
          Rendering the list as if it were the complete history hid them —
          say how many rows are shown and offer the next page. */}
      {versions.length >= loadedLimit && (
        <div className="version-list-footer">
          <span className="version-list-hint">
            Showing the {versions.length} most recent versions.
          </span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setLimit((current) => current + VERSION_PAGE_SIZE)}
            disabled={loading}
            aria-busy={loading || undefined}
          >
            {loading ? 'Loading…' : 'Show more'}
          </button>
        </div>
      )}
    </div>
  );
}
