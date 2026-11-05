import type { Thread, Worktree } from "../shared/types";

const list = new Intl.ListFormat("en", { type: "conjunction" });

/** The first message of a chat whose new worktree should take in every one of `worktrees`' branches. */
export function mergePrompt(worktrees: Worktree[], threads: Thread[]): string {
  const branches = worktrees.map((worktree) => {
    const branch = worktree.branch ?? worktree.label;
    const titles = threads.filter((t) => t.worktreePath === worktree.path && !t.archivedAt).map((t) => `“${t.title}”`);
    return titles.length > 0 ? `${branch} (${titles.join(", ")})` : branch;
  });
  return [
    `merge ${list.format(branches)}, use the context from the other threads and the git history. ` +
      "recap all merge conflict changes you made that required more than simply picking existing code from one side or the other.",
    "Then start a subagent to review all changes made here for correctness and code quality and tell me if anything that is not simply a nit is missing.",
  ].join("\n\n");
}
