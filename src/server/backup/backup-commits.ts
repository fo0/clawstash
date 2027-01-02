import {
  GitHubApiError,
  type CommitAuthor,
  type GitHubClient,
  type TreeEntry,
} from './github-client';

/**
 * The commits of one backup run: one per stash, chained onto the branch head. A
 * stash that GitHub does not take is left out and the others go on.
 */

/** The commit for one stash, and who is told what became of it. */
export interface CommitPlan {
  message: string;
  entries: TreeEntry[];
  /** Called a second time when the commit is written anew with the index. */
  onTaken: (commitSha: string) => void;
  /** Called before the index is asked again, which then leaves the stash out. */
  onRefused: (reason: string) => void;
}

/** What the next commit stands on; empty in a repository without the branch. */
export interface Position {
  commitSha?: string;
  treeSha?: string;
}

export interface CommitTarget {
  client: GitHubClient;
  owner: string;
  repo: string;
  author: CommitAuthor;
}

/**
 * Statuses that can be about what was sent: not valid, too large, or held back by
 * push protection (409). All others (token, rate limit, no such repository, GitHub
 * itself) and an answer that never came are about every stash.
 */
const ABOUT_CONTENT = new Set([400, 409, 413, 422]);

const isRefusal = (err: unknown): err is GitHubApiError =>
  err instanceof GitHubApiError && ABOUT_CONTENT.has(err.status);

/**
 * Writes the plans in order and the index with the last commit that is taken.
 * `index` is asked when it is written, so it knows who was refused before.
 * Returns the newest commit, `null` when none was taken; the branch is not moved.
 * Throws for a failure that is not about one stash.
 */
export async function writeCommits(
  target: CommitTarget,
  start: Position,
  plans: readonly CommitPlan[],
  index: () => TreeEntry,
): Promise<string | null> {
  let at = start;
  let last: { plan: CommitPlan; parent?: string; hasIndex: boolean } | undefined;
  for (const plan of plans) {
    const hasIndex = plan === plans.at(-1);
    const entries = hasIndex ? [...plan.entries, index()] : plan.entries;
    try {
      const next = await commit(target, at, plan.message, entries);
      plan.onTaken(next.commitSha);
      last = { plan, parent: at.commitSha, hasIndex };
      at = next;
    } catch (err) {
      if (!isRefusal(err)) throw err;
      // The status is not enough: a 422 also says "too many requests", a 409 that
      // the repository is empty, and an author or a path prefix that GitHub does
      // not take fails for every stash.
      // So the same has to work without the stash; this commit is never used.
      plan.onRefused(err.message);
      await commit(target, at, 'ClawStash backup check', [index()]);
    }
  }
  if (!last) return null;
  if (!last.hasIndex) {
    at = await commit(target, { ...at, commitSha: last.parent }, last.plan.message, [index()]);
    last.plan.onTaken(at.commitSha!);
  }
  return at.commitSha!;
}

async function commit(
  { client, owner, repo, author }: CommitTarget,
  { commitSha, treeSha: baseTreeSha }: Position,
  message: string,
  entries: TreeEntry[],
): Promise<Required<Position>> {
  const treeSha = await client.createTree(owner, repo, entries, baseTreeSha);
  const parents = commitSha ? [commitSha] : [];
  return {
    commitSha: await client.createCommit(owner, repo, { message, treeSha, parents, author }),
    treeSha,
  };
}
