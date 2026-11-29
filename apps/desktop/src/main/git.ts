import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { getSystemErrorMessage, promisify } from "node:util";
import type { Worktree, WorktreesFolder } from "../shared/types";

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

/** Whether the repository has a commit to branch from. */
export async function hasCommit(repo: string): Promise<boolean> {
  return exec("git", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { cwd: repo }).then(() => true, () => false);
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

/**
 * Make a new worktree on a new branch with the copy-on-write tool from packages/cow-worktree, in
 * <folder>/<repository's folder name>/<branch>. `repo` is the project's folder, its main worktree.
 */
export async function createWorktree(repo: string, branch: string, folder: WorktreesFolder, from: string = repo): Promise<Worktree> {
  // One chosen in Settings can be on a drive that's out; the default one is made if need be.
  if (folder.custom && !existsSync(folder.path)) throw new Error(`${folder.path} isn’t there any more.`);
  const dir = path.join(folder.path, path.basename(repo));
  try {
    await mkdir(folder.path, { recursive: true });
    // On its own, so a read-only volume says so: a recursive mkdir says the folder isn't there.
    await mkdir(dir).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "EEXIST") throw err;
    });
  } catch (err) {
    const errno = (err as NodeJS.ErrnoException).errno;
    throw new Error(`Couldn’t make ${dir}: ${errno ? getSystemErrorMessage(errno) : (err as Error).message}.`);
  }
  try {
    // From `from`: a new branch off its last commit, with its ignored files (node_modules…) copied.
    // On another volume it can't clone them, so it checks the branch out as git would, without them.
    // Not how its tests went there (.void/test-state.json): each starts out cleared in the new one,
    // which keeps which tests there are (.void/tests.json).
    const args = [COW_WORKTREE, branch, path.join(dir, branch.replaceAll("/", "-")), "--exclude", ".void/test-state.json"];
    const { stdout } = await exec("python3", args, { cwd: from, maxBuffer: 16 * 1024 * 1024 });
    const dest = stdout.trim().split("\n").pop();
    if (!dest) throw new Error("cow_worktree didn't print the new worktree's path.");
    return { path: dest, label: branch, branch, isMain: false };
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr?.trim();
    throw new Error(stderr ? stderr.replace(/^cow_worktree: /gm, "") : (err as Error).message);
  }
}
