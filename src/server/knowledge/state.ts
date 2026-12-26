type Metadata = Record<string, unknown>;

/** The state an agent wrote. It lives in `metadata.state`, so it is versioned and backed up. */
export function agentState(metadata: Metadata): string {
  return typeof metadata.state === 'string' ? metadata.state.trim() : '';
}

/**
 * True when `metadata.state` is a field of the user's own: no `state` write put
 * it there. `written` is the text the last one stored (`stashes.state_written`).
 */
export function holdsOwnState({ state }: Metadata, written: string | null): boolean {
  return state !== undefined && (typeof state !== 'string' || state !== written);
}

/**
 * `metadata` with this state; `''` removes it. Returns the same object when no
 * state is given or it is the one already there, so callers can tell a change
 * by identity.
 */
export function withState(metadata: Metadata, state: string | undefined): Metadata {
  if (state === undefined) return metadata;
  const next = state.trim();
  if (next === agentState(metadata)) return metadata;
  if (next) return { ...metadata, state: next };
  const { state: _removed, ...rest } = metadata;
  return rest;
}
