import { useState, useEffect, useCallback, useRef } from 'react';
import type { TokenListItem, TokenScope, NewlyCreatedToken } from '../../types';
import { api } from '../../api';
import { formatDateTime } from '../../utils/format';
import Spinner from '../shared/Spinner';
import SpecPreview from './SpecPreview';
import {
  SCOPE_LABELS,
  SCOPE_OPTIONS,
  TOKEN_EXPIRY_OPTIONS,
  buildAgentOnboardingPrompt,
  getRestConfigText,
} from './api-data';
import {
  BookIcon,
  KeyIcon,
  CopyIcon,
  PlusIcon,
  TrashIcon,
  WarningIcon,
  ChevronIcon,
  CheckIcon,
} from './icons';
import { useCopyToast, useExpandableSpecs } from './useCopyToast';
import { DELETE_CONFIRM_TIMEOUT_MS } from '../../utils/constants';

/**
 * Mirror of the server's token label cap (`CreateTokenSchema.label`,
 * `z.string().max(200)` in server/validation.ts).
 */
const MAX_TOKEN_LABEL_LENGTH = 200;

/**
 * Mirrors the server's rule (`isExpired` in server/stores/token-store.ts): a
 * token is expired from its `expiresAt` on, and an unreadable date counts as
 * expired.
 */
function isTokenExpired(expiresAt: string, nowMs: number): boolean {
  const at = Date.parse(expiresAt);
  return !Number.isFinite(at) || at <= nowMs;
}

interface Props {
  baseUrl: string;
  openApiJson: string;
  mcpSpec: string;
  /** True when the OpenAPI fetch failed — show an error instead of an endless spinner. */
  openApiFailed?: boolean;
  /** True when the MCP spec fetch failed — show an error instead of an endless spinner. */
  mcpSpecFailed?: boolean;
}

export default function TokensTab({
  baseUrl,
  openApiJson,
  mcpSpec,
  openApiFailed,
  mcpSpecFailed,
}: Props) {
  const [tokens, setTokens] = useState<TokenListItem[]>([]);
  const [tokensLoading, setTokensLoading] = useState(true);
  const [tokensError, setTokensError] = useState<string | null>(null);
  // True while the last list load failed. With no tokens in state the list
  // area used to read "No tokens created yet." right under the "Could not
  // load tokens" banner — a claim nothing had checked — and offered no way to
  // try again short of leaving the tab.
  const [loadFailed, setLoadFailed] = useState(false);
  const [label, setLabel] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<TokenScope[]>(['read']);
  // Lifetime of the token being created, in days; null = never expires.
  const [expiresInDays, setExpiresInDays] = useState<number | null>(null);
  // When the list on screen was fetched. "Expired" is judged against this,
  // not against a clock read during render.
  const [listedAt, setListedAt] = useState(0);
  const [creating, setCreating] = useState(false);
  const [newlyCreated, setNewlyCreated] = useState<NewlyCreatedToken | null>(null);
  const { copyNotice, copyFailed, handleCopy } = useCopyToast();
  const { expandedSpecs, toggleSpecPreview } = useExpandableSpecs();
  const mountedRef = useRef(true);
  // Two-click delete confirm: first click arms a per-token confirm window,
  // second click within DELETE_CONFIRM_TIMEOUT_MS actually deletes. Mirrors
  // the StashViewer delete pattern so token deletion is no longer a single
  // irreversible click.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Re-arm on every setup: under React StrictMode the effect runs
    // setup → cleanup → setup, so without this the ref would stay false
    // after the second setup and every guarded setState would be skipped.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    };
  }, []);

  const loadTokens = useCallback(async () => {
    setTokensLoading(true);
    setTokensError(null);
    try {
      const result = await api.listTokens();
      if (mountedRef.current) {
        setTokens(result.tokens || []);
        setListedAt(Date.now());
        setLoadFailed(false);
      }
    } catch (err) {
      if (mountedRef.current) {
        setLoadFailed(true);
        setTokensError('Could not load tokens. Login as admin to manage tokens.');
        console.error('Failed to load tokens:', err);
      }
    } finally {
      if (mountedRef.current) setTokensLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTokens();
  }, [loadTokens]);

  const handleCreateToken = useCallback(async () => {
    setCreating(true);
    setNewlyCreated(null);
    try {
      const result = await api.createToken(
        label.trim() || '',
        selectedScopes.length > 0 ? selectedScopes : ['read'],
        expiresInDays,
      );
      if (mountedRef.current) {
        setNewlyCreated(result);
        setLabel('');
        setSelectedScopes(['read']);
        setExpiresInDays(null);
      }
      await loadTokens();
    } catch (err) {
      if (mountedRef.current) {
        // Keep the server's reason (e.g. a label over 200 characters, a
        // missing admin session) — a bare "failed" leaves nothing to fix.
        setTokensError(
          err instanceof Error && err.message
            ? `Failed to create token: ${err.message}`
            : 'Failed to create token',
        );
        console.error('Failed to create token:', err);
      }
    } finally {
      if (mountedRef.current) setCreating(false);
    }
  }, [label, selectedScopes, expiresInDays, loadTokens]);

  const handleDeleteToken = useCallback(
    async (id: string) => {
      // First click on a token's delete button just arms the confirm state
      // (and auto-disarms after the timeout). Only a second click while this
      // token is armed proceeds to the irreversible delete.
      if (confirmDeleteId !== id) {
        setConfirmDeleteId(id);
        if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setConfirmDeleteId(null);
        }, DELETE_CONFIRM_TIMEOUT_MS);
        return;
      }
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      setConfirmDeleteId(null);
      try {
        await api.deleteToken(id);
        if (mountedRef.current) {
          if (newlyCreated?.id === id) setNewlyCreated(null);
        }
        await loadTokens();
      } catch (err) {
        if (mountedRef.current) {
          setTokensError(
            err instanceof Error && err.message
              ? `Failed to delete token: ${err.message}`
              : 'Failed to delete token',
          );
          console.error('Failed to delete token:', err);
        }
      }
    },
    [loadTokens, newlyCreated, confirmDeleteId],
  );

  const labelInputRef = useRef<HTMLInputElement>(null);

  // Takes the one-time secret off screen. Focus sat on the button that is
  // about to unmount, so hand it to the label field (the start of the next
  // create) instead of letting it fall back to <body>.
  const handleDismissNewToken = useCallback(() => {
    setNewlyCreated(null);
    labelInputRef.current?.focus();
  }, []);

  const toggleScope = useCallback((scope: TokenScope) => {
    setSelectedScopes((current) =>
      current.includes(scope) ? current.filter((s) => s !== scope) : [...current, scope],
    );
  }, []);

  return (
    <div className="api-tab-content">
      {/* Quick Access: Copy Spec Data */}
      <section className="api-section">
        <div className="api-section-header">
          <span className="api-section-icon blue">
            <BookIcon />
          </span>
          <h2>Quick Access</h2>
        </div>
        <p className="api-hint">
          Copy complete API specs for implementing REST or MCP integrations.
        </p>
        <div className="api-quick-copy-row">
          <div className="api-spec-copy-group">
            <div className="api-spec-copy-buttons">
              <button
                className="btn btn-primary api-copy-config-btn"
                onClick={() => handleCopy(getRestConfigText(baseUrl, openApiJson), 'REST API Spec')}
                title="Copy complete REST API reference with all endpoints, OpenAPI schema, and purpose description"
                disabled={!openApiJson}
              >
                <CopyIcon size={14} /> Copy REST API Spec
              </button>
              <button
                className="btn btn-ghost btn-sm api-spec-preview-toggle"
                onClick={() => toggleSpecPreview('rest-quick')}
                title={expandedSpecs.has('rest-quick') ? 'Hide preview' : 'Show preview'}
                // The chevron and the title only show the open state visually;
                // aria-expanded makes it a disclosure for assistive tech (WCAG 4.1.2).
                aria-expanded={expandedSpecs.has('rest-quick')}
              >
                <ChevronIcon expanded={expandedSpecs.has('rest-quick')} /> Preview
              </button>
            </div>
            {expandedSpecs.has('rest-quick') && (
              <SpecPreview
                content={openApiJson ? getRestConfigText(baseUrl, openApiJson) : ''}
                failed={openApiFailed}
                label="OpenAPI schema"
              />
            )}
          </div>
          <div className="api-spec-copy-group">
            <div className="api-spec-copy-buttons">
              <button
                className="btn btn-primary api-copy-config-btn api-copy-mcp-btn"
                onClick={() => handleCopy(mcpSpec, 'MCP API Spec')}
                title="Copy complete MCP specification with tool schemas, data types, and purpose description"
                disabled={!mcpSpec}
              >
                <CopyIcon size={14} /> Copy MCP API Spec
              </button>
              <button
                className="btn btn-ghost btn-sm api-spec-preview-toggle"
                onClick={() => toggleSpecPreview('mcp-quick')}
                title={expandedSpecs.has('mcp-quick') ? 'Hide preview' : 'Show preview'}
                aria-expanded={expandedSpecs.has('mcp-quick')}
              >
                <ChevronIcon expanded={expandedSpecs.has('mcp-quick')} /> Preview
              </button>
            </div>
            {expandedSpecs.has('mcp-quick') && (
              <SpecPreview content={mcpSpec} failed={mcpSpecFailed} label="MCP spec" />
            )}
          </div>
        </div>
      </section>

      {/* API Tokens */}
      <section className="api-section">
        <div className="api-section-header">
          <span className="api-section-icon amber">
            <KeyIcon />
          </span>
          <h2>API Tokens</h2>
        </div>
        <p className="api-hint">
          Tokens are stored server-side and work for both the REST API and MCP Server. The token
          value is only shown once upon creation.
        </p>

        {/* Create Token Form */}
        <div className="api-token-form">
          <div className="form-group">
            <label htmlFor="token-label">Token Label</label>
            <input
              ref={labelInputRef}
              id="token-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => {
                // Enter in the label field creates the token, matching the
                // submit-on-Enter behaviour users expect from a form.
                // Requires at least one scope so Enter can't silently create a
                // read-only token, mirroring the disabled Create button below.
                if (e.key === 'Enter' && !creating && selectedScopes.length > 0) {
                  e.preventDefault();
                  handleCreateToken();
                }
              }}
              placeholder="e.g. Monitoring, Claude Desktop, etc."
              className="form-input"
              // Mirrors the 200-character cap on `label` in
              // server/validation.ts (CreateTokenSchema). Without it an
              // over-long label was only discovered as a rejected create.
              maxLength={MAX_TOKEN_LABEL_LENGTH}
            />
          </div>
          <div className="form-group">
            {/* Was a bare <label> — with no `for` and no wrapped control it
                labelled nothing, so the four scope toggles were announced as
                unrelated buttons. A caption + role="group" ties them together
                and names the group ("Scopes"). */}
            <span className="form-label" id="token-scopes-label">
              Scopes
            </span>
            <div
              className="api-scope-buttons"
              role="group"
              aria-labelledby="token-scopes-label"
              aria-describedby="token-scopes-hint"
            >
              {SCOPE_OPTIONS.map((scope) => (
                <button
                  key={scope}
                  type="button"
                  className={`api-scope-btn ${selectedScopes.includes(scope) ? 'active' : ''}`}
                  onClick={() => toggleScope(scope)}
                  aria-pressed={selectedScopes.includes(scope)}
                >
                  {SCOPE_LABELS[scope]}
                </button>
              ))}
            </div>
            <div className="api-scope-hierarchy" id="token-scopes-hint">
              <div className="api-scope-hierarchy-item">
                <strong>Read</strong> &mdash; Read-only access (GET requests)
              </div>
              <div className="api-scope-hierarchy-item">
                <strong>Write</strong> &mdash; Read + write access (POST, PATCH, DELETE)
              </div>
              <div className="api-scope-hierarchy-item">
                <strong>Admin</strong> &mdash; Full access including token management (implies all
                scopes)
              </div>
              <div className="api-scope-hierarchy-item">
                <strong>MCP</strong> &mdash; Transport gate for the /mcp endpoint only. Grants no
                data access: combine it with Read and Write, which the MCP tools require just like
                the REST routes do.
              </div>
            </div>
          </div>
          <div className="form-group">
            <span className="form-label" id="token-expiry-label">
              Expires
            </span>
            <div className="api-scope-buttons" role="group" aria-labelledby="token-expiry-label">
              {TOKEN_EXPIRY_OPTIONS.map((option) => (
                <button
                  key={option.label}
                  type="button"
                  className={`api-scope-btn ${expiresInDays === option.days ? 'active' : ''}`}
                  onClick={() => setExpiresInDays(option.days)}
                  aria-pressed={expiresInDays === option.days}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {selectedScopes.length === 0 && (
            <p className="api-hint" role="status" style={{ marginTop: 0 }}>
              Select at least one scope to create a token.
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary api-create-token-btn"
            onClick={handleCreateToken}
            // Block creation with no scope selected — previously the form
            // silently fell back to a read-only token, which surprised users.
            disabled={creating || selectedScopes.length === 0}
            aria-busy={creating || undefined}
          >
            <PlusIcon />
            {creating ? 'Creating...' : 'Create Token'}
          </button>
        </div>

        {/* Newly Created Token. The secret is shown exactly once, so the banner
            appearing has to be announced — previously it rendered silently
            below the button that created it and a screen-reader user got no
            signal that the one and only chance to copy the token was on
            screen. `role="status"` keeps it polite (no focus steal). */}
        {newlyCreated && (
          <div className="api-new-token-banner" role="status" aria-live="polite">
            <div className="api-new-token-header">
              <WarningIcon />
              <span>Token created - copy it now!</span>
              {/* The secret used to stay on screen until the user left the
                  tab — no way to take it down once it was stored, on a page
                  that may be shared or screen-recorded. Hiding it is final:
                  stored tokens are hashed, which the tooltip says. */}
              <button
                type="button"
                className="btn btn-ghost btn-sm api-new-token-dismiss"
                onClick={handleDismissNewToken}
                title="Hide the token value. It cannot be shown again."
              >
                Done, hide token
              </button>
            </div>
            <p className="api-hint">
              The token value is only shown this one time. Copy and store it securely.
            </p>
            <div className="api-new-token-value">
              <code>{newlyCreated.token}</code>
              <button
                className="btn btn-sm api-copy-btn"
                onClick={() => handleCopy(newlyCreated.token, newlyCreated.label || 'Token')}
                title="Copy token"
                aria-label="Copy token"
              >
                <CopyIcon />
              </button>
            </div>
            {/* The token is on screen exactly once — this is the moment a user
                hands it to an agent, so offer the onboarding prompt with the
                token already filled in (the MCP tab has the placeholder form). */}
            <div className="api-spec-copy-buttons" style={{ marginTop: 10 }}>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  handleCopy(
                    buildAgentOnboardingPrompt(baseUrl, newlyCreated.token),
                    'Agent onboarding prompt',
                  )
                }
                title="Copy a prompt for your agent that contains this token, the endpoints of this instance and the steps to onboard itself"
              >
                <CopyIcon size={12} /> Copy agent onboarding prompt (with this token)
              </button>
            </div>
          </div>
        )}

        {/* Error */}
        {tokensError && (
          <div className="api-error-banner" role="alert">
            {tokensError}
          </div>
        )}

        {/* Token List */}
        <div className="api-token-list">
          {tokensLoading ? (
            <div className="api-token-empty" role="status" aria-live="polite">
              <Spinner /> Loading tokens...
            </div>
          ) : loadFailed && tokens.length === 0 ? (
            <div className="api-token-empty">
              <span>The token list could not be loaded.</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={loadTokens}
                title="Load the token list again"
              >
                Retry
              </button>
            </div>
          ) : tokens.length === 0 ? (
            <div className="api-token-empty">No tokens created yet.</div>
          ) : (
            tokens.map((token) => (
              <div key={token.id} className="api-token-item">
                <div className="api-token-info">
                  <div className="api-token-label">{token.label || 'Unnamed Token'}</div>
                  <div className="api-token-meta">
                    Created: {formatDateTime(token.createdAt)} &middot;{' '}
                    {token.expiresAt === null ? (
                      <span className="api-token-expiry">Expires: never</span>
                    ) : isTokenExpired(token.expiresAt, listedAt) ? (
                      <span
                        className="api-token-expiry api-token-expired"
                        title="The server rejects this token. Delete it and create a new one."
                      >
                        Expired: {formatDateTime(token.expiresAt)}
                      </span>
                    ) : (
                      <span className="api-token-expiry">
                        Expires: {formatDateTime(token.expiresAt)}
                      </span>
                    )}
                  </div>
                  <div className="api-token-scopes">
                    {token.scopes.map((scope) => (
                      <span key={scope} className="api-scope-badge">
                        {SCOPE_LABELS[scope]}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="api-token-actions">
                  <div className="api-token-prefix">
                    <code>{token.tokenPrefix}••••••••••••</code>
                    {/* The copy button only appears for the token that was just
                        created, i.e. the only row where the full secret is still
                        in memory. It used to be offered for every row and copied
                        the bare prefix — a value that authenticates nothing, so
                        the success toast promised a working token that wasn't.
                        Stored tokens are hashed and cannot be re-shown. */}
                    {newlyCreated?.id === token.id ? (
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() =>
                          handleCopy(newlyCreated.token, token.label || 'Unnamed Token')
                        }
                        title="Copy full token"
                        aria-label="Copy full token"
                      >
                        <CopyIcon size={12} />
                      </button>
                    ) : (
                      <span className="api-token-prefix-hint" title="Shown once at creation time">
                        shown once
                      </span>
                    )}
                  </div>
                  <button
                    className={`btn btn-sm api-delete-btn${
                      confirmDeleteId === token.id
                        ? ' btn-danger api-delete-btn-confirm'
                        : ' btn-ghost'
                    }`}
                    onClick={() => handleDeleteToken(token.id)}
                    title={
                      confirmDeleteId === token.id
                        ? 'Click again to permanently delete this token'
                        : 'Delete token'
                    }
                    aria-label={
                      confirmDeleteId === token.id
                        ? `Confirm delete token ${token.label || 'Unnamed Token'}`
                        : `Delete token ${token.label || 'Unnamed Token'}`
                    }
                  >
                    {confirmDeleteId === token.id ? 'Delete?' : <TrashIcon />}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {copyNotice && (
        <div
          className={`api-copy-notice-toast${copyFailed ? ' api-copy-notice-toast-failed' : ''}`}
          role="status"
          aria-live="polite"
        >
          {copyFailed ? <WarningIcon /> : <CheckIcon />} {copyNotice}
        </div>
      )}
    </div>
  );
}
