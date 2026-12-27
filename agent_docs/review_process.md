# Review Process

This file defines the review process. It runs via the `basic-review` skill, **on demand** and, in orchestrator mode, once per milestone without a request, at the latest before a push that runs CI (`.claude/skills/orca/SKILL.md`, contract 13) -- the done-skill never auto-runs it. Everything below applies once a review runs.

## Core Rules

1. **A review, once started, is a full review** -- every category below, no cherry-picking. Scope may narrow (diff vs. full read), coverage may not. In orchestrator mode it runs once per milestone over the combined diff, not per package (`.claude/skills/orca/SKILL.md`, contract 13).
2. **Never commit with unfixed P0/P1 findings from a review that ran** -- fix them first, or defer explicitly per the Fixing Rules. A package commit in orchestrator mode gets no review of its own: it waits for its milestone's review.
3. **Deterministic checks run first** -- linter/types/tests catch what they catch. The review covers what tools cannot.
4. **Fix, don't list** -- when a finding is actionable, fix it immediately. Don't just document it.
5. **Re-review after fixes** -- if fixes touched code, re-run automated checks and re-review affected categories only.

## Severity Definitions

Severity is based on impact, not category:

| Severity               | Definition                                                 | Examples                                                                                                        |
| ---------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **P0 -- Critical**     | Can cause data loss, security breach, or production crash  | SQL injection, unvalidated user input to exec(), missing auth checks on write endpoints, null deref in hot path |
| **P1 -- Important**    | Functionally incorrect, poor DX, or fast-growing tech debt | Wrong error handling, missing edge cases, unsafe type casts, deprecated APIs                                    |
| **P2 -- Nice-to-have** | Code smells, performance optimizations, style improvements | Duplicated code, missing memoization, magic numbers, long parameter lists                                       |

## Workflow

```
Implement -> Run automated checks -> Fix failures ->
Code Review (all categories) -> Fix P0/P1 -> Re-check if needed ->
Regression & Complexity QA ->
Unresolved findings -> BACKLOG.md ->
Learnings/context -> MEMORY.md / SCRATCHPAD.md ->
UI Review (if UI changed) ->
Commit
```

In orchestrator mode a package runs its scoped checks and commits; this workflow runs at its milestone (`.claude/skills/orca/SKILL.md`, contract 13).

### Error Recovery

- **Automated checks fail and fix is unclear:** Document the failure, inform the user, do NOT commit. Suggest possible causes.
- **Review finds issue outside current scope:** Log to BACKLOG.md with context, do not fix unless trivial.
- **Circular fix loop (fix breaks something else):** After 2nd iteration -> inform user. After 3rd -> invoke `.claude/skills/stuck/SKILL.md` -- the 4th attempt without user input is forbidden.

## Automated Checks

Run in this order before the review -- the same order everywhere it appears (CLAUDE.md _Commands_, `.claude/loop.md`, the routines' `verify:` chain):

```bash
npm install              # Dependencies current
npm run format           # Prettier write -- FIRST, or CI's format:check fails on drift
npx tsc --noEmit         # Types pass (CI runs typecheck before lint)
npm run lint             # ESLint (correctness rules; Prettier owns formatting)
npm test                 # Tests (vitest)
npm run build            # Build succeeds
```

> ESLint runs correctness rules only (`eslint.config.js`); formatting stays with Prettier. Scope + the deliberately disabled rule families: the ESLint note under CLAUDE.md "Commands".

### Test execution constraints (autonomy + zero-cost)

Apps in this workspace are built and verified by AI agents end-to-end. Tests must therefore be:

- **Agent-runnable without setup** -- no manual env-var injection, no credentials prompt, no interactive login.
- **Zero-cost** -- no real API calls (paid LLMs, SaaS APIs, payment processors), no real cloud resources, no real production DB writes.
- **Deterministic** -- fake clocks, fake random, in-memory DBs, mocked transports.
- **Self-contained** -- runnable on every change as part of the standard test command.
- **Fast** -- budget: a CI job <= ~5 min, a pull-request run <= ~10 min, judged on the median of its recent green runs as the run history reports them -- never by starting a run to measure. The runner uses every core it gets (an explicit worker count where its default leaves cores idle -- a runner that keeps one core back runs one worker on a 2-vCPU machine), and a test pays no cost it does not assert: no real wait, no production-strength hash or backoff -- a seam instead. Over budget: name the dominant step and its cause and fix it there; a faster test keeps every case and assertion, and a new job cut (sharding) renames the checks a merge rule reads, so the owner decides it. **Never by checking less:** no test skipped, deselected or deleted, no stage dropped, no timeout lowered.

External boundaries (HTTP, DB, queue, LLM, payment, mail) -> always mock or use ephemeral in-memory fakes. Real-service smoke/E2E tests only on explicit user request, never as default automated check. If a planned test would hit a paid or production resource, replace it with a mocked equivalent or move it to a manual checklist.

**Tests grow by cases, not by files** (owner's rule):

- **Look first.** The test that already covers the unit gets the new case: a row in its table, an assertion where the setup is the same. A new test file is for a unit that has none; a unit is a source file, not a single function.
- **One level per behavior** -- the cheapest one that fails when the behavior breaks, never the same assertion again one level up.
- **No mock of this repo's own modules.** The fake sits at the external boundary behind them; where no seam lets it in, the change adds the smallest one. A test file that already mocks one keeps that mock: the new case goes in there and adds no further one.

They bind the tests a change adds or edits. Existing tests are not rewritten on the side.

## Review Scope

### Default: Diff-based review

- Review is based on changed files (diff): the uncommitted changes and what the branch has committed since its base -- at a milestone, since the last reviewed one.
- Only changed and directly affected files are read.

### Full-read review (when needed)

- New files are always read completely.
- Security-critical changes: also check adjacent files.
- On explicit user request.

### Large-scale changes (>30 changed files)

- Group by change type (refactoring, feature, config etc.).
- P0 categories for all files.
- P1/P2 only for feature-relevant files, rest by sampling.

## Review Categories

Ordered by priority.

Eight categories, fixed numbering -- the report table indexes into them, so the set and the order do not change. What counts as a finding inside a category is current engineering knowledge applied to this stack (TypeScript strict, React 19, Next.js 16 App Router), not a list maintained here (optimizer Invariant 6); the **scope line** is what fixes the boundary between neighbouring categories.

### P0 -- Critical (always fix immediately)

| #   | Category                | Scope -- where this category starts and stops                                                                                                                                  |
| --- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Security**            | Anything an attacker could reach: untrusted input crossing a trust boundary, authn/authz, secrets, unsafe execution, crypto misuse. Deeper audit: the `basic-sec-review` skill |
| 2   | **Bugs & Logic Errors** | Code that is wrong for inputs it is _meant_ to handle -- control flow, state, concurrency, resource lifetime, unhandled failure at boundaries                                  |

### P1 -- Important (fix by default, defer only if disproportionate effort)

| #   | Category                    | Scope -- where this category starts and stops                                                                                                                            |
| --- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 3   | **Edge Cases**              | Code that is wrong for inputs it is _not_ meant to handle -- empty, absent, boundary, malformed, concurrent, slow, failing                                               |
| 4   | **Typing & Type Safety**    | Whether the type system is actually carrying its weight: honest signatures, no escape hatches without a reason, exhaustiveness where the language offers it              |
| 5   | **Modern Coding Standards** | Idiom and currency for _this_ project's stack and version -- including APIs deprecated since the code was written. Judge against what is current now, not against a list |

### P2 -- Contextual (review when relevant, defer freely)

| #   | Category                          | Scope -- where this category starts and stops                                                                                                                                  |
| --- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 6   | **Code Smells**                   | Structure that will cost the next change: duplication, dead weight, oversized units, coupling. New code in an oversized file is _Growth_ below: fixed now, never deferred      |
| 7   | **Performance**                   | Cost that scales the wrong way -- per-item work that should be batched, repeated work that should be cached, unbounded growth. Measured or clearly reasoned, never speculative |
| 8   | **Readability & Maintainability** | Whether the next agent can follow it: naming, organization, and comments where the _why_ is not in the code                                                                    |

## Pre-Report Gate

The category tables decide _what_ is worth looking for. This gate decides what is worth **reporting** -- and it applies to every finding, in every category, P0 included.

A review whose findings are half taste and half guesswork is worse than no review: the reader stops trusting the table, and the two real defects in it are read as fast as the eleven opinions. So each candidate finding answers all four questions before it gets a row. **Any "no" or "not sure" drops it, or downgrades it one severity.**

| #   | Question                                                                            | Why it disqualifies                                                                                                                                                |
| --- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Can I name file and line?**                                                       | A finding that cannot be located cannot be acted on. "Somewhere in the auth layer" is a hunch with a category attached                                             |
| 2   | **Can I state the concrete failure -- this input, this state, this wrong outcome?** | If the trigger cannot be named, the pattern was matched, not the code. This is the question that separates a bug from a resemblance to one                         |
| 3   | **Did I read the surrounding context -- callers, imports, the tests?**              | Most apparent defects are already handled one frame up or made impossible by a type. Reporting without looking spends the author's time to save the reviewer's     |
| 4   | **Is it in the diff?**                                                              | Findings in untouched code are out of scope -- **except at P0**, which is reported wherever it is found. Everything else goes to `BACKLOG.md` instead of the table |

Two more rules that keep the table readable:

- **Confidence floor: report at ~80% or better.** Below that, either look until you are above it or leave it out. A maybe-finding costs a real investigation and returns nothing.
- **Consolidate by cause, not by occurrence.** Twelve call sites missing the same guard are **one** finding with a count and one representative location -- never twelve rows. Twelve rows hide the single fix behind twelve decisions.

Taste is not a finding. A different-but-equivalent way to write something is only reportable when it violates a convention this project has actually written down (`CLAUDE.md` -> _Coding Conventions_, `agent_docs/coding-conventions.md`); otherwise it is the reviewer's preference wearing a severity.

**The gate is reported, not silent.** The summary line names how many candidates it dropped -- that number is the evidence the filter ran, and a review that drops nothing across a large diff is a filter that was skipped, not a clean diff.

## Review Execution

1. **Re-read every changed file** with the Read tool -- completely, not from memory. New files in full.
2. Evaluate each file against all categories (P0 first, then P1, then P2 where relevant).
3. **Run every candidate finding through the Pre-Report Gate** -- before fixing anything. A finding that does not survive it is not worth a fix either, and fixing first is how the gate gets skipped in practice.
4. Fix findings inline where possible.
5. Write the results -- the return of a delegated review; the user gets them only for a review they asked for or a finding left to them (`CLAUDE.md -> Reporting to the user`):

```
### Code Review Results

| # | Category | Sev | Status | Finding | Action |
|---|----------|-----|--------|---------|--------|
| 1 | Security | P0 | Fixed | Unvalidated input in X | Added validation |
| 2 | Bugs & Logic | P0 | Pass | -- | -- |
| 3 | Edge Cases | P1 | Pass | -- | -- |
| ... | ... | ... | ... | ... | ... |

Summary: X categories checked | Y fixed | Z deferred -> Backlog | N dropped at the Pre-Report Gate
```

**Status:** Pass | Fixed | Blocked (needs user input) | Deferred -> Backlog

## Fixing Rules

| Severity    | Action                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------- |
| P0 findings | Fix immediately, always                                                                           |
| P1 findings | Fix by default. Defer only if effort is clearly disproportionate -- document reasoning in Backlog |
| P2 findings | Fix if trivial (<5 min). Otherwise defer to Backlog                                               |

Every backlog entry follows `agent_docs/backlog_process.md`. In a public repo an open security hole gets none (its _Rules_ 10): it goes into the review's return and to the user in the chat, and the _Commit Gate_ counts that as logged.

A fix that grows into restructuring is a refactoring -- `agent_docs/refactoring_guidelines.md` says when one happens and how.

## Regression & Complexity QA

After all review fixes are applied, re-read the full implementation one more time:

| Check                      | What to look for                                                                                                                                                                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Regressions**            | Did a fix break existing behavior? Changed return values, removed fallbacks, altered control flow?                                                                                                                                                                                  |
| **Unnecessary complexity** | Did the implementation add indirection or branching that isn't needed?                                                                                                                                                                                                              |
| **Consistency**            | Do the changes fit the surrounding code only where it keeps the documented rules and the owner's latest request? A pattern that breaks them is a finding, never one to match.                                                                                                       |
| **Growth**                 | Did the diff put new code into a file that is now past `Max file length`, a new test beside one that covers the unit, or a new mock of an own module? Fixed in this change, never a backlog entry (`agent_docs/refactoring_guidelines.md -> Growth`, _Test execution constraints_). |

Rules:

- Re-read every changed file again (not from memory).
- If this pass finds issues, fix them and re-run automated checks. Do NOT loop more than once.
- A _Growth_ find in code that is already committed: move the new code into a file of its own in one more commit, re-run the checks and re-read that move. Nothing else is reopened.

## UI Review (only when UI code changed)

**The owner's rules first.** Where `.claude/skills/ui-mockup/SKILL.md` exists, its _UI rules_ are the house decisions every changed screen is checked against, one rule at a time; a violation is at least P1, and so is a doc the change contradicts without correcting it, or an Accepted ADR it contradicts that no owner request in chat superseded -- the fix keeps the ADR and proposes the superseding one (`agent_docs/adr_template.md -> Lifecycle`). This repo's written UI conventions -- colour tokens, class names with the prefix of their screen, the width steps of the app -- live in `agent_docs/coding-conventions.md` and are checked like any documented rule. **Then two axes, in this order:** **accessibility**, which adds no visible prose -- the detail goes into accessible names and tooltips, visible text never grows for it -- then **responsiveness**. Apply current standards for both; findings take the severity the definitions above give them (an unreachable control is a bug, not a nit). An existing screen is precedent only where it keeps the house rules; one that breaks them is a finding, never a pattern to match.

Browser-level verification of a nontrivial UI change is its own step: `.claude/skills/verify/SKILL.md`.

## Subagent Delegation

**Delegation is the default for work that waits long, reads raw material in bulk or implements across files** -- orchestrator mode is on from session start (`CLAUDE.md -> Subagents`, contract in `.claude/skills/orca/SKILL.md`), so that work goes to subagents at width 5, while short units stay with the orchestrator (the skill's contract, item 1). Where the surface allows it, **run them asynchronously and keep working** -- spawn-and-block gives up most of the benefit -- and step in when one goes off track or is missing context it cannot discover.

**The review itself is delegated, and to a different agent than wrote the code.** A fresh-context reviewer reads the diff without holding the author's intent, which is why it finds what self-critique does not; the author re-reading its own work verifies what it meant, not what it wrote. Where a change can fail in more than one way, seat _distinct_ lenses from the roster (`architect`, `domain`, `security`, `docs`) rather than a second reviewer with the same one -- agreement between identical lenses is not evidence of correctness. The orchestrator still owns the process: it reads the returned diffs, decides what the findings mean, and holds the commit gate.

**The role carries the lens.** The roster and the seat criterion per role are canonical in `CLAUDE.md -> Subagents` (every brief names its role, so the vocabulary is closed there); this table says what each lens looks at. A role is _how the assignment is framed_, not a separate mechanism: it goes to the seat its weight calls for, whose brief names the lens, the standard it answers to, and what its return must contain:

| Role          | Lens it applies                                                                          |
| ------------- | ---------------------------------------------------------------------------------------- |
| `architect`   | Structural fit, boundaries, what this makes hard later                                   |
| `implementer` | The change itself, in this repo's idiom                                                  |
| `reviewer`    | Correctness of the diff, against a fresh reading -- a different agent than the author    |
| `domain`      | Whether this matches how the subject actually works                                      |
| `product`     | Is this what was asked, is the scope right, what is "done"                               |
| `docs`        | What a reader needs that the diff does not say                                           |
| `security`    | Trust boundaries, untrusted input, secrets -> `.claude/skills/basic-sec-review/SKILL.md` |

Roles are lenses, not a standing panel: a typo fix needs `implementer` and `reviewer`, a new integration may need five. Repo-local roles go in `.claude/agents/*.md` only for a role _this_ repo seats often enough to be worth a file, and only fixed at the `model:` and `effort:` of one of the seats there; role-framed assignments cover the rest and cannot drift out of date.

**The seat carries model and effort.** The `subagent_type` is one of the seats in `.claude/agents/` -- `opus-high`, `opus-xhigh`, `opus-max`, or `opus-medium` to watch a pipeline or collect raw data -- and each seat's `description` says which work it takes; the policy behind them (floor, exception, the types that never run) is the skill's contract, item 4.

## Subagent Selection Rules

- **Classify before every spawn, in doubt `opus-high`** -- each seat's description names the work it takes. A plan before non-trivial implementation is `opus-xhigh` work, and its packages then go to the seats their own weight calls for; a short unit among them stays with the orchestrator (the skill's contract, item 1). Carrying the whole plan out in the main thread is plain behavior, for `/orca off` only.
- **Parallelize independent work** -- multiple Agent calls in one message when no dependencies exist.
- **In orchestrator mode, raw material in bulk is task work.** Long logs, transcripts or many files go to a subagent; a short search, a known file read for a short unit (the skill's contract, item 1) and the _verification_ reads -- `git status`, `git diff`, reading a returned change -- are the orchestrator's own. `/orca off` restores plain behavior.
- **Pass full context** -- subagents have no conversation history. Include the goal, file paths, line numbers, the known facts, what was already tried, and the return format (the skill's contract, item 7).
- **Trust but verify** -- a subagent's summary describes intent, not necessarily the actual change. Inspect diffs after write-capable subagents finish.

The main agent retains responsibility for the review process itself.

## Commit Gate

Only commit when:

- [ ] All automated checks pass
- [ ] All P0 findings are fixed, unless the user explicitly overrides one; P1 fixed or explicitly deferred with reasoning
- [ ] Deferred findings are logged in BACKLOG.md
- [ ] Learnings/context captured in MEMORY.md or SCRATCHPAD.md (if applicable)
- [ ] Documentation updated if needed
- [ ] Commit message follows project's Git Conventions
- [ ] UI review done (if UI changed)

Exception: a package commit in orchestrator mode needs only its scoped checks green; the rest of this list runs at its milestone, before anything of it goes into a push that runs CI other than a stop's (`.claude/skills/orca/SKILL.md`, contracts 11 and 13).

<!-- Generated by claude-code-optimizer v1.111.0 -->
