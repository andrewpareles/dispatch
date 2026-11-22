import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { Worktree } from "../shared/types";

const exec = promisify(execFile);

// Running from the monorepo (dist/main -> packages/cow-worktree). A packaged app will
// need to ship this script and point here instead.
const COW_WORKTREE = path.join(__dirname, "..", "..", "..", "..", "packages", "cow-worktree", "cow_worktree.py");

export async function listWorktrees(repo: string): Promise<Worktree[]> {
  const { stdout } = await exec("git", ["worktree", "list", "--porcelain", "-z"], {
    cwd: repo,
    maxBuffer: 16 * 1024 * 1024,
  });
  // Records of NUL-terminated "key value" lines, each starting with "worktree <path>".
  const records: Record<string, string>[] = [];
  for (const line of stdout.split("\0")) {
    if (line.startsWith("worktree ")) {
      records.push({ worktree: line.slice("worktree ".length) });
    } else if (line && records.length > 0) {
      const space = line.indexOf(" ");
      records[records.length - 1][space < 0 ? line : line.slice(0, space)] = space < 0 ? "" : line.slice(space + 1);
    }
  }
  return records
    .map((r, i) => ({ r, isMain: i === 0 }))
    .filter(({ r }) => !("bare" in r) && !("prunable" in r))
    .map(({ r, isMain }) => {
      const branch = r.branch?.replace(/^refs\/heads\//, "") ?? null;
      return { path: r.worktree, label: branch ?? path.basename(r.worktree), branch, isMain };
    });
}

/** The main worktree of the repository containing `dir`. */
export async function mainWorktreePath(dir: string): Promise<string> {
  let worktrees: Worktree[];
  try {
    worktrees = await listWorktrees(dir);
  } catch {
    throw new Error(`${path.basename(dir)} isn’t a git repository.`);
  }
  const main = worktrees.find((w) => w.isMain);
  if (!main) throw new Error(`${path.basename(dir)} has no main worktree.`);
  return main.path;
}

/** Delete a worktree's folder, uncommitted changes and all, then its branch. */
export async function deleteWorktree(repo: string, worktree: Worktree): Promise<void> {
  try {
    await exec("git", ["worktree", "remove", "--force", worktree.path], { cwd: repo });
    if (worktree.branch) await exec("git", ["branch", "-D", worktree.branch], { cwd: repo });
  } catch (err) {
    throw new Error((err as { stderr?: string }).stderr?.trim() || (err as Error).message);
  }
}

/** Renames a worktree's branch; git says why if it can't (a name that isn't allowed, or is taken). */
export async function renameBranch(worktree: string, from: string, to: string): Promise<void> {
  try {
    await exec("git", ["branch", "-m", from, to], { cwd: worktree });
  } catch (err) {
    // Its reason, without the hints about git's docs that follow it.
    const reason = (err as { stderr?: string }).stderr
      ?.split("\n")
      .filter((line) => line.trim() && !line.startsWith("hint:"))
      .join("\n")
      .replace(/^(fatal|error): /gm, "");
    throw new Error(reason || (err as Error).message);
  }
}

/** Make a new worktree on a new branch with the copy-on-write tool from packages/cow-worktree. */
export async function createWorktree(repo: string, branch: string, from: string = repo): Promise<Worktree> {
  try {
    // From `from`: a new branch off its last commit, with its ignored files (node_modules…) copied.
    const { stdout } = await exec("python3", [COW_WORKTREE, branch], { cwd: from, maxBuffer: 16 * 1024 * 1024 });
    const dest = stdout.trim().split("\n").pop();
    if (!dest) throw new Error("cow_worktree didn't print the new worktree's path.");
    return { path: dest, label: branch, branch, isMain: false };
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr?.trim();
    throw new Error(stderr ? stderr.replace(/^cow_worktree: /gm, "") : (err as Error).message);
  }
}
