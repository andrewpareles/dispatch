import { BrowserWindow } from "electron";
import { execFile } from "node:child_process";
import { open, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { MergeState, PullRequestSummary, Worktree, WorktreeStatus } from "../shared/types";
import { listWorktrees } from "./git";
import { repoPullRequests } from "./github";

const exec = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await exec("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

/** Tells the windows an agent just ran tools in the worktree, so they look at its changes now rather than at their next look. */
export function worktreeChanged(worktree: string): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send("worktree:changed", worktree);
}

/**
 * Uncommitted changes and merge state of each worktree, keyed by path, and the pull requests
 * its branch has had since the worktree was made.
 */
export async function projectStatus(repo: string, worktrees: Worktree[]): Promise<Record<string, WorktreeStatus>> {
  const [defaultBranch, prs] = await Promise.all([defaultBranchOf(repo), pullRequestsByBranch(repo)]);
  const statuses = await Promise.all(
    worktrees.map(async (w) => {
      const folder = await stat(w.path).catch(() => null);
      if (!folder?.isDirectory()) return null;
      // A task's branches started off it, so they have its commits: they don't count as having taken them in.
      const branches = worktrees.flatMap((b) => (b.task === w.path && b.branch ? [b.branch] : []));
      const [changes, merge, committedAt] = await Promise.all([
        uncommittedLines(w.path),
        mergeState(repo, w, defaultBranch, prs, branches),
        git(w.path, "log", "-1", "--format=%ct").then((out) => Number(out.trim()) * 1000 || 0, () => 0),
      ]);
      // Its branch's name may have had pull requests before this worktree was made.
      const since = folder.birthtimeMs || 0;
      const own = (w.branch && w.branch !== defaultBranch ? (prs.get(w.branch) ?? []) : []).filter((pr) => pr.createdAt >= since);
      return [w.path, { ...changes, ...merge, prs: own, activeAt: Math.max(committedAt, since) }] as const;
    }),
  );
  return Object.fromEntries(statuses.filter((s) => s !== null));
}

/** The repository's pull requests by branch, newest first. */
async function pullRequestsByBranch(repo: string): Promise<Map<string, PullRequestSummary[]>> {
  const byBranch = new Map<string, PullRequestSummary[]>();
  for (const pr of await repoPullRequests(repo)) byBranch.set(pr.headRefName, [...(byBranch.get(pr.headRefName) ?? []), pr]);
  return byBranch;
}

/** Lines added/removed vs HEAD, counting untracked files as added. */
async function uncommittedLines(dir: string): Promise<{ added: number; removed: number }> {
  let added = 0;
  let removed = 0;
  const numstat = await git(dir, "diff", "HEAD", "--numstat", "-z").catch(() => "");
  for (const record of numstat.split("\0")) {
    const m = /^(\d+)\t(\d+)\t/.exec(record); // binary files show "-\t-" and are skipped
    if (m) {
      added += Number(m[1]);
      removed += Number(m[2]);
    }
  }
  const untracked = await git(dir, "ls-files", "--others", "--exclude-standard", "-z").catch(() => "");
  let budget = 8 * 1024 * 1024; // don't read more than this much untracked content per worktree
  for (const file of untracked.split("\0").filter(Boolean).slice(0, 500)) {
    if (budget <= 0) break;
    const { lines, bytes } = await countLines(path.join(dir, file), Math.min(budget, 1024 * 1024));
    added += lines;
    budget -= bytes;
  }
  return { added, removed };
}

// Plain unified diffs whatever the user's git config says (colors, external diff tools, prefixes).
export const PATCH = ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];

/**
 * The changes since a commit, committed or not, as a unified diff: tracked files as they are vs
 * then, then untracked files. Since HEAD, the same changes as `uncommittedLines` counts.
 */
export async function diffSince(dir: string, since: string): Promise<string> {
  const tracked = await git(dir, "-c", "core.quotePath=false", "diff", since, ...PATCH).catch(() => "");
  const untracked = await git(dir, "ls-files", "--others", "--exclude-standard", "-z").catch(() => "");
  const files = untracked.split("\0").filter(Boolean).slice(0, 500);
  const added: string[] = [];
  for (let i = 0; i < files.length; i += 8) {
    added.push(...(await Promise.all(files.slice(i, i + 8).map((file) => newFileDiff(dir, file)))));
  }
  return tracked + added.join("");
}

/** An untracked file as a diff from nothing. `git diff --no-index` exits with 1 when the two differ. */
async function newFileDiff(dir: string, file: string): Promise<string> {
  try {
    return await git(dir, "-c", "core.quotePath=false", "diff", "--no-index", ...PATCH, "--", "/dev/null", file);
  } catch (err) {
    return (err as { code?: number; stdout?: string }).code === 1 ? ((err as { stdout?: string }).stdout ?? "") : "";
  }
}

async function countLines(file: string, limit: number): Promise<{ lines: number; bytes: number }> {
  try {
    const handle = await open(file, "r");
    try {
      const buffer = Buffer.alloc(limit);
      const { bytesRead } = await handle.read(buffer, 0, limit, 0);
      const data = buffer.subarray(0, bytesRead);
      if (data.includes(0)) return { lines: 0, bytes: bytesRead }; // binary
      let lines = 0;
      for (const byte of data) if (byte === 10) lines++;
      if (bytesRead > 0 && data[bytesRead - 1] !== 10) lines++;
      return { lines, bytes: bytesRead };
    } finally {
      await handle.close();
    }
  } catch {
    return { lines: 0, bytes: 0 };
  }
}

async function mergeState(
  repo: string,
  worktree: Worktree,
  defaultBranch: string | null,
  prs: Map<string, PullRequestSummary[]>,
  /** A task's branches: that they have its commits doesn't make it merged. */
  own: string[] = [],
): Promise<{ merge: MergeState; pr?: { number: number; url: string } }> {
  const branch = worktree.branch;
  if (!branch || branch === defaultBranch) return { merge: "none" };
  const pr = prs.get(branch)?.[0];
  if (pr?.state === "MERGED") return { merge: "merged", pr: { number: pr.number, url: pr.url } };
  if (pr?.state === "OPEN") return { merge: "pr-open", pr: { number: pr.number, url: pr.url } };

  const ref = `refs/heads/${branch}`;
  const mine = [branch, ...own];
  const [unique, head, created] = await Promise.all([
    // Commits on the branch that no other local branch or remote branch has (its own upstream aside).
    git(repo, "rev-list", "--count", ref, "--not", ...mine.map((b) => `--exclude=${b}`), "--branches", ...mine.map((b) => `--exclude=*/${b}`), "--remotes")
      .then((out) => Number(out.trim()))
      .catch(() => 0),
    git(repo, "rev-parse", ref).then((out) => out.trim()).catch(() => null),
    // The oldest reflog entry is where the branch was created.
    git(repo, "reflog", "show", "--format=%H", ref, "--")
      .then((out) => out.trim().split("\n").pop() || null)
      .catch(() => null),
  ]);
  if (unique > 0) return { merge: "unmerged" };
  // Everything is in some other branch: merged, unless it never had commits of its own.
  return { merge: created && created === head ? "none" : "merged" };
}

/** The branch pull requests go into: origin's HEAD, else the branch of the repository's own checkout. */
export async function defaultBranchOf(repo: string): Promise<string | null> {
  const remoteHead = await git(repo, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD").catch(() => "");
  if (remoteHead.trim()) return remoteHead.trim().replace(/^origin\//, "");
  // Else the branch of the repository's own checkout.
  return (await listWorktrees(repo).catch(() => [])).find((w) => w.isMain)?.branch ?? null;
}

