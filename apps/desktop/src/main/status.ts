import { execFile } from "node:child_process";
import { open, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { MergeState, Worktree, WorktreeStatus } from "../shared/types";
import { listWorktrees } from "./git";

const exec = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await exec("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

interface PullRequest {
  number: number;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
}

/** Uncommitted changes and merge state of each worktree, keyed by path. */
export async function projectStatus(repo: string, worktrees: Worktree[]): Promise<Record<string, WorktreeStatus>> {
  const [defaultBranch, prs] = await Promise.all([defaultBranchOf(repo), pullRequests(repo)]);
  const statuses = await Promise.all(
    worktrees.map(async (w) => {
      if (!(await isDirectory(w.path))) return null;
      const [changes, merge] = await Promise.all([uncommittedLines(w.path), mergeState(repo, w, defaultBranch, prs)]);
      return [w.path, { ...changes, ...merge }] as const;
    }),
  );
  return Object.fromEntries(statuses.filter((s) => s !== null));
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
const PATCH = ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];

/** The same changes as `uncommittedLines` counts, as a unified diff: tracked files vs HEAD, then untracked files. */
export async function uncommittedDiff(dir: string): Promise<string> {
  const tracked = await git(dir, "-c", "core.quotePath=false", "diff", "HEAD", ...PATCH).catch(() => "");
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
  prs: Map<string, PullRequest>,
): Promise<{ merge: MergeState; pr?: { number: number; url: string } }> {
  const branch = worktree.branch;
  if (!branch || branch === defaultBranch) return { merge: "none" };
  const pr = prs.get(branch);
  if (pr?.state === "MERGED") return { merge: "merged", pr: { number: pr.number, url: pr.url } };
  if (pr?.state === "OPEN") return { merge: "pr-open", pr: { number: pr.number, url: pr.url } };

  const ref = `refs/heads/${branch}`;
  const [unique, head, created] = await Promise.all([
    // Commits on the branch that no other local branch or remote branch has (its own upstream aside).
    git(repo, "rev-list", "--count", ref, "--not", `--exclude=${branch}`, "--branches", `--exclude=*/${branch}`, "--remotes")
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

async function defaultBranchOf(repo: string): Promise<string | null> {
  const remoteHead = await git(repo, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD").catch(() => "");
  if (remoteHead.trim()) return remoteHead.trim().replace(/^origin\//, "");
  // Else the branch of the repository's own checkout.
  return (await listWorktrees(repo).catch(() => [])).find((w) => w.isMain)?.branch ?? null;
}

const prCache = new Map<string, { at: number; prs: Map<string, PullRequest> }>();

/** Pull requests by head branch, newest first, from the GitHub CLI; cached for a minute. */
async function pullRequests(repo: string): Promise<Map<string, PullRequest>> {
  const cached = prCache.get(repo);
  if (cached && Date.now() - cached.at < 60_000) return cached.prs;
  const prs = new Map<string, PullRequest>();
  try {
    const { stdout } = await exec(
      "gh",
      ["pr", "list", "--state", "all", "--limit", "200", "--json", "headRefName,number,url,state"],
      { cwd: repo, timeout: 15_000, env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" } },
    );
    for (const pr of JSON.parse(stdout) as (PullRequest & { headRefName: string })[]) {
      if (!prs.has(pr.headRefName)) prs.set(pr.headRefName, pr);
    }
  } catch {
    // gh missing, signed out, or not a GitHub repo: no PR info.
  }
  prCache.set(repo, { at: Date.now(), prs });
  return prs;
}

const isDirectory = (dir: string) => stat(dir).then((s) => s.isDirectory(), () => false);
