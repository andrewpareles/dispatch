import type { Thread, Worktree } from "../shared/types";

const list = new Intl.ListFormat("en", { type: "conjunction" });

/** The first message of a chat whose new worktree should take in every one of `worktrees`' branches; the Merge worktrees skill goes with it. */
export function mergeMessage(worktrees: Worktree[], threads: Thread[]): string {
  const branches = worktrees.map((worktree) => {
    const branch = worktree.branch ?? worktree.label;
    const titles = threads.filter((t) => t.worktreePath === worktree.path && !t.archivedAt).map((t) => `“${t.title}”`);
    return titles.length > 0 ? `${branch} (${titles.join(", ")})` : branch;
  });
  return `merge ${list.format(branches)}`;
}
