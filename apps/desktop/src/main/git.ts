import { app } from "electron";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import { getSystemErrorMessage } from "node:util";
import type { Worktree, WorktreesFolder } from "../shared/types";
import { exec } from "./children";

// The copy-on-write tool new worktrees are made with: in the packaged app, in its Resources, where python3 can read it
// (electron-builder.yml's extraResources); running from the monorepo, in packages/cow-worktree (from dist/main).
const COW_WORKTREE = app.isPackaged
  ? path.join(process.resourcesPath, "cow-worktree", "cow_worktree.py")
  : path.join(__dirname, "..", "..", "..", "..", "packages", "cow-worktree", "cow_worktree.py");

/** A repository's worktrees as git listed them, every one it knows (`paths`, pruned ones too), and its files as they were just before. */
interface Listing {
  signature: string;
  worktrees: Worktree[];
  paths: string[];
}
const listings = new Map<string, Listing>();

/**
 * The repository's worktrees, as git lists them. Asked again only once what it lists them from
 * has changed since (see `listingSignature`), so asking often, as the app does, costs no git.
 */
export async function listWorktrees(repo: string): Promise<Worktree[]> {
  const gitDir = await ownGitFolder(repo);
  if (!gitDir) return (await gitWorktreeList(repo)).worktrees;
  const last = listings.get(repo);
  // Taken before git is asked: any change from then on is seen next time.
  const signature = await listingSignature(gitDir, last?.paths ?? []);
  if (last?.signature !== signature) listings.set(repo, { signature, ...(await gitWorktreeList(repo)) });
  // Callers change what they're given.
  return listings.get(repo)!.worktrees.map((w) => ({ ...w }));
}

/** The repository's own git folder, `.git` in its checkout; null for anything else (a submodule's, say), which git is asked about each time. */
async function ownGitFolder(repo: string): Promise<string | null> {
  const dir = path.join(repo, ".git");
  return (await stat(dir).catch(() => null))?.isDirectory() ? dir : null;
}

/**
 * What `git worktree list` goes by, as it is now: the repository's HEAD (its branch), its
 * worktrees' folders in .git/worktrees (each one's HEAD and gitdir, and the files in it, a lock
 * say), and whether each worktree it knows is still there (a gone one is pruned).
 */
async function listingSignature(gitDir: string, paths: string[]): Promise<string> {
  const look = (file: string) => stat(file).then((s) => `${s.mtimeMs}/${s.size}`, () => "-");
  const admin = path.join(gitDir, "worktrees");
  const names = (await readdir(admin).catch(() => [] as string[])).sort();
  const looks = await Promise.all([
    look(path.join(gitDir, "HEAD")),
    look(admin),
    ...names.flatMap((name) => [look(path.join(admin, name)), look(path.join(admin, name, "HEAD")), look(path.join(admin, name, "gitdir"))]),
    ...paths.map((p) => look(path.join(p, ".git"))),
  ]);
  return JSON.stringify([names, paths, looks]);
}

/** A path git gave, as the system writes it: on Windows, with backslashes (git for Windows writes C:/…), as Node's are. */
const native = (p: string): string => (process.platform === "win32" ? path.normalize(p) : p);

async function gitWorktreeList(repo: string): Promise<{ worktrees: Worktree[]; paths: string[] }> {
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
  const worktrees = records
    .map((r, i) => ({ r, isMain: i === 0 }))
    .filter(({ r }) => !("bare" in r) && !("prunable" in r))
    .map(({ r, isMain }) => {
      const branch = r.branch?.replace(/^refs\/heads\//, "") ?? null;
      return { path: native(r.worktree), label: branch ?? path.basename(r.worktree), branch, isMain };
    });
  return { worktrees, paths: records.map((r) => native(r.worktree)) };
}

/**
 * `git symbolic-ref --short <ref>` in the repository, as git last said, until the ref's file (or
 * the reftable it may be in instead) changes; "" when it's not there.
 */
export async function symbolicRef(repo: string, ref: string): Promise<string> {
  const ask = () => exec("git", ["symbolic-ref", "--quiet", "--short", ref], { cwd: repo }).then(({ stdout }) => stdout.trim(), () => "");
  const gitDir = await ownGitFolder(repo);
  if (!gitDir) return ask();
  const look = (file: string) => stat(file).then((s) => `${s.mtimeMs}/${s.size}`, () => "-");
  const signature = (await Promise.all([look(path.join(gitDir, ref)), look(path.join(gitDir, "reftable", "tables.list"))])).join("|");
  const key = `${repo}\0${ref}`;
  const last = symbolicRefs.get(key);
  if (last?.signature === signature) return last.value;
  const value = await ask();
  symbolicRefs.set(key, { signature, value });
  return value;
}
const symbolicRefs = new Map<string, { signature: string; value: string }>();

/** Whether the repository has a commit to branch from. */
export async function hasCommit(repo: string): Promise<boolean> {
  return exec("git", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { cwd: repo }).then(() => true, () => false);
}

/** Whether `dir` is in a git repository. */
export async function isRepository(dir: string): Promise<boolean> {
  return exec("git", ["rev-parse", "--git-dir"], { cwd: dir }).then(() => true, () => false);
}

/**
 * The worktrees of the repository at `dir`, and whether it is one. A plain folder, which isn't,
 * is its own one worktree: its chats work in it, as a repository's with no commit to branch from do.
 */
export async function worktreesOf(dir: string): Promise<{ git: boolean; worktrees: Worktree[] }> {
  try {
    return { git: true, worktrees: await listWorktrees(dir) };
  } catch {
    return { git: false, worktrees: [{ path: dir, label: path.basename(dir), branch: null, isMain: true }] };
  }
}

/** A project's folder for `dir`: its repository's own checkout, or the folder itself, a plain one. */
export async function projectRoot(dir: string): Promise<string> {
  return mainWorktreePath(dir).catch(() => dir);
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
    // Out of the way at once (renamed, on its own volume) and forgotten by git; its files go after, however many there are.
    const away = path.join(path.dirname(archivedFrom(worktree.path) ?? worktree.path), `.deleting-${path.basename(worktree.path)}-${Date.now()}`);
    const moved = await rename(worktree.path, away).then(() => true, () => false);
    if (moved) {
      await exec("git", ["worktree", "prune"], { cwd: repo });
      void rm(away, { recursive: true, force: true });
    } else await exec("git", ["worktree", "remove", "--force", worktree.path], { cwd: repo });
    await leftArchive(worktree.path);
    if (worktree.branch) await exec("git", ["branch", "-D", worktree.branch], { cwd: repo });
  } catch (err) {
    throw new Error((err as { stderr?: string }).stderr?.trim() || (err as Error).message);
  }
}

/** Where an archived worktree's folder goes, out of the way: into .archived, beside it (on its volume, so it's a rename). */
export function archiveFolder(worktree: string): string {
  return path.join(path.dirname(worktree), ".archived", path.basename(worktree));
}

/** Where a folder in .archived goes back to, as it was archived from there; null for any other folder. */
export function archivedFrom(folder: string): string | null {
  const dir = path.dirname(folder);
  return path.basename(dir) === ".archived" ? path.join(path.dirname(dir), path.basename(folder)) : null;
}

/** Moves a worktree's folder, as git does (which keeps track of where it is), to `to`: not over anything there but an empty folder. */
export async function moveWorktree(repo: string, from: string, to: string): Promise<void> {
  // git moves it into a folder that's there, rather than in its place.
  await rmdir(to).catch(() => undefined);
  if (existsSync(to)) throw new Error(`There’s already a folder at ${to}.`);
  try {
    await mkdir(path.dirname(to), { recursive: true });
    await exec("git", ["worktree", "move", from, to], { cwd: repo });
  } catch (err) {
    throw new Error((err as { stderr?: string }).stderr?.trim().replace(/^fatal: /, "") || (err as Error).message);
  }
  await leftArchive(from);
}

/** A folder gone from .archived: that goes too, once it's empty. */
async function leftArchive(folder: string): Promise<void> {
  if (archivedFrom(folder)) await rmdir(path.dirname(folder)).catch(() => undefined);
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

let python: Promise<[string, string[]] | null> | null = null;

/**
 * Python 3, to run the copy-on-write tool with: python3, or on Windows (where python.org's installer makes no python3) the
 * py launcher or python; null if there's none (Windows' Store alias for python, which only says to install it, isn't one).
 */
function python3(): Promise<[string, string[]] | null> {
  python ??= (async () => {
    const tries: [string, string[]][] = process.platform === "win32" ? [["py", ["-3"]], ["python", []], ["python3", []]] : [["python3", []]];
    for (const [file, pre] of tries) {
      const ok = await exec(file, [...pre, "-c", "import sys; sys.exit(sys.version_info < (3, 8))"], { timeout: 15_000 }).then(() => true, () => false);
      if (ok) return [file, pre];
    }
    return null;
  })();
  return python;
}

/**
 * Make a new worktree on a new branch with the copy-on-write tool from packages/cow-worktree, in
 * <folder>/<repository's folder name>/<branch>. `repo` is the project's folder, its main worktree. With no Python 3 to run it
 * with, git makes it, as the tool does where it can't clone: the branch checked out, without the ignored files.
 */
/** Where createWorktree puts `branch`'s worktree: known before it's made. */
function plannedWorktreePath(repo: string, branch: string, folder: WorktreesFolder): string {
  return path.join(folder.path, path.basename(repo), branch.replaceAll("/", "-"));
}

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
    const to = plannedWorktreePath(repo, branch, folder);
    const py = await python3();
    if (!py) {
      await exec("git", ["worktree", "add", "-b", branch, to, "HEAD"], { cwd: from, maxBuffer: 16 * 1024 * 1024 });
      return { path: to, label: branch, branch, isMain: false };
    }
    const args = [...py[1], COW_WORKTREE, branch, to, "--exclude", ".void/test-state.json"];
    // In UTF-8, as Windows' pipes aren't, so a path with letters outside ASCII comes back as it is
    const { stdout } = await exec(py[0], args, { cwd: from, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PYTHONUTF8: "1" } });
    const dest = stdout.trim().split("\n").pop()?.trim();
    if (!dest) throw new Error("cow_worktree didn't print the new worktree's path.");
    return { path: dest, label: branch, branch, isMain: false };
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr?.trim();
    throw new Error(stderr ? stderr.replace(/^cow_worktree: /gm, "") : (err as Error).message);
  }
}
