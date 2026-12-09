import { app } from "electron";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { exec, ExecError } from "./children";
import { messageOf } from "../shared/model";
import { shellEnv } from "./shellEnv";

/** git in `cwd`: what it printed; rejects with what git said. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const done = await exec({ file: "git", args, cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  return done.stdout;
}

const quiet = (cwd: string, ...args: string[]) => git(cwd, ...args).catch(() => "");

const GH_TIMEOUT_MS = 60_000;

/** The GitHub CLI, signed in as the user: on the app's PATH, else the login shell's (an app opened from the Dock doesn't get Homebrew's). */
export async function gh(cwd: string, run: { args: string[]; input?: string }): Promise<string> {
  const env = await shellEnv();
  try {
    const done = await exec({ file: "gh", args: run.args, cwd, input: run.input, timeout: GH_TIMEOUT_MS, env: { ...env, PATH: `${process.env.PATH ?? ""}:${env.PATH ?? ""}`, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" } });
    return done.stdout;
  } catch (error) {
    throw new Error(messageOf(error).includes("ENOENT") ? "The GitHub CLI (gh) isn't installed." : messageOf(error));
  }
}

// The copy-on-write tool new worktrees are made with (packages/cow-worktree): a new branch with the checkout's ignored files
// (node_modules and the like) cloned, in a fraction of the time and space of a plain checkout.
const COW = app.isPackaged ? path.join(process.resourcesPath, "cow-worktree", "cow_worktree.py") : path.join(__dirname, "..", "..", "..", "..", "packages", "cow-worktree", "cow_worktree.py");
const WORKTREES = path.join(homedir(), ".void", "worktrees");
const BRANCH_CHARS = 40;

/** A branch's name from a task's title: "add-dark-mode-3f2a". */
const branchName = (title: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, BRANCH_CHARS) || "task"}-${randomBytes(2).toString("hex")}`;

/** Where a new worktree goes, and its new branch. */
export interface WorktreePlan {
  path: string;
  branch: string;
}

/** Where a new worktree from `source` goes, at once; null if the repository has no commit to branch from (it works in its own checkout). */
export async function planWorktree(source: string, title: string): Promise<WorktreePlan | null> {
  if (!(await quiet(source, "rev-parse", "--verify", "--quiet", "HEAD^{commit}")).trim()) return null;
  const branch = branchName(title);
  // Kept by project: an agent's worktree, made from its task's, goes with the project's others.
  const shared = (await quiet(source, "rev-parse", "--path-format=absolute", "--git-common-dir")).trim();
  return { path: path.join(WORKTREES, path.basename(shared ? path.dirname(shared) : source), branch), branch };
}

/**
 * Makes a planned worktree: a new branch from `source`'s last commit (a project's checkout, or a task's worktree for one
 * of its agents), with its ignored files (node_modules and the like) but not its uncommitted changes. It takes seconds.
 */
export async function makeWorktree(source: string, plan: WorktreePlan): Promise<void> {
  await mkdir(path.dirname(plan.path), { recursive: true });
  await exec({ file: "python3", args: [COW, plan.branch, plan.path], cwd: source }).catch((error: unknown) => {
    throw new Error(messageOf(error).replace(/^cow_worktree: /gm, ""));
  });
}

/** A new worktree from `source`, planned and made: its folder. */
export async function createWorktree(source: string, title: string): Promise<string> {
  const plan = await planWorktree(source, title);
  if (plan) await makeWorktree(source, plan);
  return plan?.path ?? source;
}

/** The branch a worktree is on. */
export async function branchOf(cwd: string): Promise<string> {
  return (await quiet(cwd, "rev-parse", "--abbrev-ref", "HEAD")).trim() || "HEAD";
}

/** Deletes a task's worktree, changes and all, and its branch. Its repository's own checkout stays. */
export async function removeWorktree(repo: string, worktree: string): Promise<void> {
  if (path.resolve(worktree) === path.resolve(repo)) return;
  const branch = (await quiet(worktree, "rev-parse", "--abbrev-ref", "HEAD")).trim();
  await git(repo, "worktree", "remove", "--force", worktree);
  if (branch && branch !== "HEAD") await quiet(repo, "branch", "-D", branch);
}

/** The branch a worktree's work goes into: origin's default, else main or master. */
export async function baseBranch(cwd: string): Promise<string> {
  const remote = (await quiet(cwd, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")).trim();
  if (remote) return remote.replace(/^origin\//, "");
  const local = await Promise.all(["main", "master"].map(async (name) => ((await quiet(cwd, "rev-parse", "--verify", "--quiet", name)).trim() ? name : null)));
  return local.find((name) => name !== null) ?? "HEAD";
}

/** Where the worktree's branch left its base branch. */
async function forkPoint(cwd: string): Promise<string> {
  return (await quiet(cwd, "merge-base", "HEAD", await baseBranch(cwd))).trim() || "HEAD";
}

const PATCH = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];
const NEW_FILES_SHOWN = 200;

/** Everything the worktree's branch changed since it left its base branch, committed or not, new files too, as a unified diff. */
export async function diff(cwd: string): Promise<string> {
  const tracked = await quiet(cwd, ...PATCH, await forkPoint(cwd));
  const untracked = (await quiet(cwd, "ls-files", "--others", "--exclude-standard", "-z")).split("\0").filter(Boolean).slice(0, NEW_FILES_SHOWN);
  // A new file, against nothing: git exits with 1 when the two differ.
  const added = await Promise.all(untracked.map((file) => exec({ file: "git", args: [...PATCH, "--no-index", "--", "/dev/null", file], cwd }).then((done) => done.stdout, (error: unknown) => (error instanceof ExecError ? error.ran.stdout : ""))));
  return tracked + added.join("");
}

/** The files the worktree's branch changed, as git's --stat lists them. */
export async function stat(cwd: string): Promise<string> {
  return (await quiet(cwd, "diff", "--stat", await forkPoint(cwd))).trim();
}

const PEOPLE = 12;

/** The user (git's user.name) and the repository's authors, most commits first. */
export async function people(repo: string): Promise<{ me: string | null; people: string[] }> {
  const me = (await quiet(repo, "config", "user.name")).trim() || null;
  const counts = new Map<string, number>();
  for (const name of (await quiet(repo, "log", "-n", "400", "--format=%an")).split("\n").filter(Boolean)) counts.set(name, (counts.get(name) ?? 0) + 1);
  const authors = [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return { me, people: [...new Set([...(me ? [me] : []), ...authors])].slice(0, PEOPLE) };
}
