import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ChangesScope, CommitSummary } from "../shared/types";
import { diffSince, PATCH } from "./status";

const exec = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await exec("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

/** A commit, by its hash, short or whole. */
export const isCommit = (scope: string): boolean => /^[0-9a-f]{7,64}$/i.test(scope);

/**
 * Where the worktree's branch left `baseBranch` (its task's branch, or the repository's default
 * one): where they meet. null without one, or when git can't find it.
 */
async function baseOf(worktree: string, baseBranch: string | null): Promise<string | null> {
  if (!baseBranch) return null;
  for (const ref of [baseBranch, `origin/${baseBranch}`]) {
    const base = await git(worktree, "merge-base", "HEAD", ref).then((out) => out.trim(), () => "");
    if (base) return base;
  }
  return null;
}

/** The commits on the worktree's branch since it left its base branch, newest first (on the base itself, none). */
export async function branchCommits(worktree: string, baseBranch: string | null): Promise<CommitSummary[]> {
  const base = await baseOf(worktree, baseBranch);
  if (!base) return [];
  const out = await git(worktree, "log", "-n", "200", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%at%x1e", `${base}..HEAD`).catch(() => "");
  return out
    .split("\x1e")
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [hash, short, subject, author, at] = record.split("\x1f");
      return { hash, short, subject, author, at: Number(at) * 1000 };
    });
}

/**
 * What a worktree's Changes tab shows, as a unified diff: all its branch's changes since it left
 * its base branch, committed or not ("all"); those not committed ("uncommitted"); or one commit's,
 * against its first parent.
 */
export async function reviewDiff(worktree: string, scope: ChangesScope, baseBranch: string | null): Promise<string> {
  if (scope === "uncommitted") return diffSince(worktree, "HEAD");
  if (scope === "all") return diffSince(worktree, (await baseOf(worktree, baseBranch)) ?? "HEAD");
  const [, ...parents] = (await git(worktree, "rev-list", "--parents", "-n", "1", scope)).trim().split(" ");
  // The first commit has nothing before it: all it has, added.
  return parents.length > 0
    ? git(worktree, "-c", "core.quotePath=false", "diff", `${scope}^1`, scope, ...PATCH)
    : git(worktree, "-c", "core.quotePath=false", "show", "--format=", ...PATCH, scope);
}
