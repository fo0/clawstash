type Metadata = Record<string, unknown>;

/** The state an agent wrote. It lives in `metadata.state`, so it is versioned and backed up. */
export function agentState(metadata: Metadata): string {
  return typeof metadata.state === 'string' ? metadata.state.trim() : '';
}

/** True when `metadata.state` is a user's own field of another type, not a state. */
export function holdsOtherState(metadata: Metadata): boolean {
  return metadata.state !== undefined && typeof metadata.state !== 'string';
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
