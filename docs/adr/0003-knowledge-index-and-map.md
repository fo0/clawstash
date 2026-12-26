# ADR-0003: Knowledge index beside the stash relations, map in place of the graph screen

- **Status:** Accepted
- **Date:** 2026-12-26
- **Decider(s):** the owner, in chat
- **Tags:** storage, search, mcp, frontend

## Context

An agent that comes back to a store, and a person who opens it, need to know what belongs together, what is true now and what changed since last time. The store could not say that. `stash_relations` only knows shared tags, and with a few dozen tagged stashes nearly everything is tied to nearly everything; the graph drawn from it cannot be read.

The texts do hold the answer: they name each other's names, addresses and versions. ClawStash is one process on one SQLite file, runs offline and on small machines, and older clients use the graph endpoints.

## Decision

We will compute a knowledge index from the stored texts, in tables of its own beside `stash_relations`, in the background and by fixed rules without a language model. The new web GUI shows it as a map with up to 20 main stashes on fixed places instead of the graph screen. The graph endpoints and the MCP tool `get_tag_graph` stay as they are.

## Consequences

### Positive

- Each tie comes with its reason, so a wrong one can be recognised and traced to a rule.
- The same store gives the same answer everywhere; no key, no cost per write, nothing leaves the server.
- The index is derived: it can be emptied and built again at any time, and is neither exported nor backed up.
- A place on the map stays, so people find a stash again where it was.

### Negative / Trade-offs

- Rules only see what is written down. What they cannot know, an agent says with `state` and `links`.
- After an upgrade or an import the overview is incomplete until the index is built.
- A change of the rules makes every stash go through the index once more.
- Two sets of relations exist. New features read the index; `stash_relations` serves the graph endpoints only.

### Neutral

- State, links and places cannot be derived. They are stored as data, and exported.
- The web and the stdio process may both build; every step can be repeated without harm.

## Alternatives Considered

- **Language model or embeddings** -- rejected: needs a key or a large local model, costs on every write, and gives ties without a reason one can check.
- **Extending `stash_relations`** -- rejected: its rows are written with each stash and served by the graph endpoints, whose answers would change.
- **Computing on request** -- rejected: comparing all stashes takes too long for one request in a process that serves everything else meanwhile.
- **Keeping the graph screen with better ties** -- rejected: a drawing that moves with each visit gives no place to remember, and it grows with the store.

## References

- `src/server/knowledge/`, tables in `src/server/db-migrations.ts` (`knowledge_kept`, `knowledge_index`)
- What to know before changing it: `agent_docs/key-patterns.md` -> _Knowledge Index_
- [#860](https://github.com/fo0/clawstash/issues/860)
