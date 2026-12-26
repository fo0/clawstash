type Metadata = Record<string, unknown>;

/** The state an agent wrote. It lives in `metadata.state`, so it is versioned and backed up. */
export function agentState(metadata: Metadata): string {
  return typeof metadata.state === 'string' ? metadata.state.trim() : '';
}

/**
 * What a write leaves of `written` (`stashes.state_written`): nothing once the
 * metadata say something else, so that a field of the user's own does not turn
 * into a state when it happens to say the same later.
 */
export function keptMark(metadata: Metadata, written: string | null): string | null {
  return written === agentState(metadata) ? written : null;
}

/**
 * True when `metadata.state` is a field of the user's own: no `state` write put
 * it there. `written` is the text one stored (`stashes.state_written`).
 */
export function holdsOwnState({ state }: Metadata, written: string | null): boolean {
  return state !== undefined && (typeof state !== 'string' || state.trim() !== written);
}

/**
 * New metadata from a caller, with the state a `state` write stored unless they
 * bring a `state` themselves: an agent that replaces its own fields does not
 * think of that one. A `state` key without a value takes it away.
 */
export function carryState(next: Metadata, existing: Metadata, written: string | null): Metadata {
  if ('state' in next || existing.state === undefined || holdsOwnState(existing, written)) {
    return next;
  }
  return { ...next, state: existing.state };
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
