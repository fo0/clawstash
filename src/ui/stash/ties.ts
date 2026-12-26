import type { StashContext, Tie } from '../../knowledge-types';
import type { LinkKind, Stash } from '../../types';
import { inOrder } from './Band';

/** One stash that belongs to this one, as a row says it. */
export interface TieRow {
  id: string;
  name: string;
  /** "Part of", "both on caddy". */
  why: string;
  /** Said by an agent or by hand, not found in the texts. */
  said: boolean;
  /** Missing while it is not known: the related stashes load later, or it is far down. */
  tie?: Tie;
}

const LINK_WORDS: Record<LinkKind, string> = {
  part_of: 'Part of',
  see: 'See',
  replaces: 'Replaces',
};
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The reason: of the one it hangs on the word the server chose for that. */
export const whyOf = (tie: Tie, belongs: StashContext['belongs'] | undefined): string =>
  tie.id === belongs?.id ? belongs.why : tie.why;

/**
 * Links of this stash first, then those that lead here, then what the texts
 * have in common. A link stands here also when the related stashes did not load.
 */
export function tieRows(stash: Stash, context: StashContext | null): TieRow[] {
  const related = context ? inOrder(context) : [];
  const links = (stash.links ?? []).map((link): TieRow => {
    const tie = related.find(({ id }) => id === link.to);
    return { id: link.to, name: link.name, why: LINK_WORDS[link.as], said: true, tie };
  });
  const others = related
    .filter(({ id }) => !links.some((link) => link.id === id))
    .map((tie): TieRow => {
      const said = tie.by === 'agent';
      const why = said ? capital(tie.why) : whyOf(tie, context?.belongs);
      return { id: tie.id, name: tie.name, why, said, tie };
    });
  return [...links, ...others.filter((it) => it.said), ...others.filter((it) => !it.said)];
}
