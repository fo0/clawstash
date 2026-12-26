import type { StashContext } from '../../knowledge-types';

/** Between the name of a thing and what is said about it: "caddy — reverse proxy". */
const BREAK = /\s+[—–|·-]\s+|:\s+|\s+(?=[([])/;

/** The part of a name one reads first, and the rest, which is set lighter. */
export function splitName(name: string): { lead: string; rest: string } {
  const at = BREAK.exec(name);
  const lead = at ? name.slice(0, at.index).trim() : name;
  const rest = at ? name.slice(at.index + at[0].length).trim() : '';
  return lead.length > 1 && rest ? { lead, rest } : { lead: name, rest: '' };
}

/** The stash that took the place of this one, as an agent said it. */
export const successorOf = (context: StashContext | null) =>
  context?.related.find((tie) => tie.by === 'agent' && tie.why.startsWith('replaced by'));
