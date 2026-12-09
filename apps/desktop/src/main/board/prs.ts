import type { Task } from "../../shared/model";
import type { Files } from "../files";
import { baseBranch, gh, git, stat } from "../git";
import type { Helpers } from "../helpers";
import type { Tasks } from "./tasks";

const REFRESH_MS = 60_000;

interface Draft {
  title: string;
  body: string;
}

/** A task's pull request: made by its swarm manager (create_pr), merged as its project says, or when asked (merge_pr). */
export class Prs {
  private refreshed = 0;

  constructor(private readonly board: { tasks: Tasks; helpers: Helpers; files: Files }) {}

  /** Commits what's left, pushes, makes the pull request, and merges it if its project says so: what happened, for the manager. */
  async open(id: string, draft: Draft): Promise<string> {
    const { tasks } = this.board;
    const task = await tasks.find(id);
    if (!task.cwd) throw new Error("The task hasn't started.");
    if (task.pr.state === "open") return `It has one already: #${String(task.pr.number)}, ${task.pr.url}.`;
    const pr = await publish({ cwd: task.cwd, draft });
    await tasks.update(id, (t) => void (t.pr = { state: "open", ...pr }));
    const merged = (await tasks.settings(task.projectId)).merge === "off" ? "It's for the user to merge." : await this.merge(id, { asked: false, draft });
    return `Opened #${String(pr.number)}: ${pr.url}. ${merged}`;
  }

  /** Merges its pull request: when asked, whatever its project says; by itself, as its project says (its tests passed before it was made). */
  async merge(id: string, how: { asked: boolean; draft: Draft | null }): Promise<string> {
    const { tasks } = this.board;
    const task = await tasks.find(id);
    if (task.pr.state !== "open" || !task.cwd) return "It has no pull request to merge.";
    const held = how.asked ? null : await this.held({ task: { ...task, cwd: task.cwd }, draft: how.draft });
    if (held) return held;
    const number = String(task.pr.number);
    try {
      // GitHub's auto-merge first: it merges once the repo's required checks pass.
      await gh(task.cwd, { args: ["pr", "merge", number, "--squash", "--auto"] });
      return "Auto-merge is on: GitHub merges it once its checks pass.";
    } catch {
      await gh(task.cwd, { args: ["pr", "merge", number, "--squash"] });
      await tasks.update(id, (t) => void (t.done = true));
      return "Merged.";
    }
  }

  /** Why it isn't to merge by itself, under its project's merge-rules.md; null if it may. */
  private async held(pr: { task: Task & { cwd: string }; draft: Draft | null }): Promise<string | null> {
    const { tasks, helpers, files } = this.board;
    if ((await tasks.settings(pr.task.projectId)).merge !== "rules") return null;
    const verdict = await helpers.mayMerge(await files.rules(pr.task.projectId), { title: pr.draft?.title ?? pr.task.title, body: pr.draft?.body ?? "", stat: await stat(pr.task.cwd), taskId: pr.task.id });
    return verdict.merge ? null : `It's for the user to merge: ${verdict.reason}`;
  }

  /** A project's open pull requests as GitHub has them now (at most once a minute): merged ones are done. Those of tasks that run here (`here`). */
  async refresh(projectId: string, here: (task: Task) => boolean): Promise<void> {
    if (Date.now() - this.refreshed < REFRESH_MS) return;
    this.refreshed = Date.now();
    const open = (await this.board.tasks.all()).filter((t): t is Task & { cwd: string; pr: { state: "open" } } => t.projectId === projectId && !t.done && t.pr.state === "open" && t.cwd !== null && here(t));
    await Promise.all(
      open.map(async (task) => {
        const state = await gh(task.cwd, { args: ["pr", "view", String(task.pr.number), "--json", "state", "--jq", ".state"] }).catch(() => "");
        if (state.trim() === "MERGED") await this.board.tasks.update(task.id, (t) => void (t.done = true));
      }),
    );
  }
}

/** Commits what's left in a worktree, pushes its branch and makes its pull request. */
async function publish(pr: { cwd: string; draft: Draft }): Promise<{ number: number; url: string }> {
  const { cwd, draft } = pr;
  if ((await git(cwd, "status", "--porcelain")).trim()) {
    await git(cwd, "add", "-A");
    await git(cwd, "commit", "-m", draft.title, "-m", "Made with Dispatch.");
  }
  const branch = (await git(cwd, "rev-parse", "--abbrev-ref", "HEAD")).trim();
  await git(cwd, "push", "-u", "origin", "HEAD");
  const printed = await gh(cwd, { args: ["pr", "create", "--title", draft.title, "--body-file", "-", "--base", await baseBranch(cwd), "--head", branch], input: draft.body });
  const url = printed.trim().split("\n").at(-1) ?? "";
  return { number: Number(/\/pull\/(\d+)/.exec(url)?.[1] ?? 0), url };
}
