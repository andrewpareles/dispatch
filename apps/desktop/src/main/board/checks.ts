import { createHash } from "node:crypto";
import type { Result, Task, Test } from "../../shared/model";
import { exec, ExecError } from "../children";
import type { Chats } from "../chats";
import { diff } from "../git";
import { notify } from "../notify";
import { shellEnv } from "../shellEnv";
import type { Tasks } from "./tasks";

export interface Failure {
  name: string;
  summary: string;
  detail: string;
}

const TEST_TIMEOUT_MS = 900_000;
const TAIL_LINES = 60;
const DETAIL_LINES = 30;
const SUMMARY_CHARS = 200;
const DETAIL_CHARS = 6000;
const REASON_CHARS = 1000;
/** How much of the changes a reviewer is given (it can read the worktree for the rest). */
const DIFF_SHOWN = 80_000;

/** A test's command, run in a worktree: how it went. */
async function runCommand(command: string, run: { cwd: string; signal: AbortSignal }): Promise<Result> {
  try {
    await exec({ file: "/bin/sh", args: ["-c", command], cwd: run.cwd, env: await shellEnv(), timeout: TEST_TIMEOUT_MS, signal: run.signal });
    return { state: "passed", summary: "Passed." };
  } catch (error) {
    if (run.signal.aborted || !(error instanceof ExecError)) return { state: "error", summary: run.signal.aborted ? "Stopped." : String(error) };
    const tail = `${error.ran.stdout}${error.ran.stderr}`.trim().split("\n").slice(-TAIL_LINES);
    const line = [...tail].reverse().find((l) => /error|fail|✗|assert|expected/i.test(l)) ?? tail.at(-1) ?? "";
    return { state: "failed", summary: `Exit ${String(error.ran.code)}: ${line.trim().slice(0, SUMMARY_CHARS)}`, detail: tail.join("\n").slice(-DETAIL_CHARS) };
  }
}

/**
 * A task's checks. Whenever its swarm's done (its manager's and its agents' turns all over) and the work's changed since
 * it was last reviewed, its reviewers (agents that only read) review all of it, each in its own chat, against its spec
 * and its own instructions; what they find goes back to its manager, round after round, until they pass, it stops them,
 * or it's out of rounds. Tests run as its manager or a reviewer asks, and before its pull request.
 */
export class Checks {
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly board: { tasks: Tasks; chats: Chats }) {}

  stop(id: string): void {
    this.running.get(id)?.abort();
  }

  async runTests(task: Task, run: { tests: Test[]; signal: AbortSignal }): Promise<Failure[]> {
    const failures: Failure[] = [];
    for (const test of run.tests) {
      if (run.signal.aborted || !task.cwd) break;
      await this.board.tasks.record(task.id, { id: test.id, result: { state: "running" } });
      const result = await runCommand(test.command, { cwd: task.cwd, signal: run.signal });
      await this.board.tasks.record(task.id, { id: test.id, result });
      if (result.state === "failed") failures.push({ name: test.name, summary: result.summary, detail: result.detail });
    }
    return failures;
  }

  /** Stops its reviews: they don't run again until the user writes to its manager. */
  async stopReviews(id: string, reason: string): Promise<void> {
    await this.board.tasks.update(id, (t) => void (t.review = { state: "stopped", reason: reason.slice(0, REASON_CHARS) }));
  }

  /** Once its swarm's done: its reviewers review all the work, if it changed since they last did. */
  async review(id: string): Promise<void> {
    const { tasks } = this.board;
    const task = await tasks.find(id);
    if (!task.cwd || task.done || this.running.has(id) || task.review.state === "stopped" || task.review.state === "exhausted") return;
    const changes = await diff(task.cwd);
    const hash = createHash("sha1").update(changes).digest("hex");
    if (!changes.trim() || (hash === task.reviewed && task.review.state !== "fixing")) return;
    const controller = new AbortController();
    this.running.set(id, controller);
    try {
      await tasks.update(id, (t) => Object.assign(t, { reviewed: hash, review: { state: "running" } }));
      const failures = await this.ask(task, { diff: changes, signal: controller.signal });
      if (controller.signal.aborted) await tasks.update(id, (t) => void (t.review = { state: "idle" }));
      else await this.settle(id, failures);
    } finally {
      this.running.delete(id);
    }
  }

  /** Its reviewers, each given the changes in its own chat, all at once; what each found is its finish_review verdict. */
  private async ask(task: Task, run: { diff: string; signal: AbortSignal }): Promise<Failure[]> {
    const { tasks, chats } = this.board;
    // Its first line's the line the chat shows; the rest, opened.
    const text = `Round ${String(task.round + 1)}\n\nReview all the work, against the spec and your instructions. Its changes since it left its base branch:\n\n\`\`\`\`diff\n${run.diff.slice(0, DIFF_SHOWN)}\n\`\`\`\`\n\nEnd with finish_review.`;
    for (const id of task.reviewers) await tasks.record(task.id, { id, result: { state: "running" } });
    await Promise.all(task.reviewers.map((id) => chats.send(id, { role: "app", about: "review", text })));
    const stop = () => {
      for (const id of task.reviewers) chats.stop(id);
    };
    run.signal.addEventListener("abort", stop, { once: true });
    await Promise.all(task.reviewers.map((id) => chats.whenIdle(id)));
    run.signal.removeEventListener("abort", stop);
    return this.verdicts(await tasks.find(task.id));
  }

  /** Its reviewers' verdicts: the failures, by name; one that gave none is marked so (it's not a failure). */
  private async verdicts(task: Task): Promise<Failure[]> {
    const failures: Failure[] = [];
    for (const id of task.reviewers) {
      const result = task.results[id];
      const name = (await this.board.chats.get(id))?.title ?? "A reviewer";
      if (result?.state === "running") await this.board.tasks.record(task.id, { id, result: { state: "error", summary: "It gave no verdict." } });
      if (result?.state === "failed") failures.push({ name, summary: result.summary, detail: result.detail });
    }
    return failures;
  }

  /** What comes of a review: passed (its manager makes the pull request, if the project says to); else what failed goes to its manager, until it's out of rounds. */
  private async settle(id: string, failures: Failure[]): Promise<void> {
    const { tasks, chats } = this.board;
    const task = await tasks.find(id);
    const settings = await tasks.settings(task.projectId);
    const { manager } = task;
    if (!failures.length) {
      await tasks.update(id, (t) => void (t.review = { state: "passed" }));
      if (settings.autoPr && task.pr.state === "none" && manager) await chats.send(manager, { role: "app", about: "review", text: "Passed\n\nIts reviewers passed it. Make its pull request with create_pr." });
      return;
    }
    if (task.round >= settings.rounds || !manager) {
      await tasks.update(id, (t) => void (t.review = { state: "exhausted" }));
      notify({ id: manager ?? "", title: task.title, what: `Still failing after ${String(settings.rounds)} rounds` });
      return;
    }
    await tasks.update(id, (t) => Object.assign(t, { review: { state: "fixing" }, round: t.round + 1 }));
    await chats.send(manager, { role: "app", about: "review", text: failuresText(failures) });
  }
}

/** What its reviewers found, for its manager: which failed (the line its chat shows), then what each found. */
function failuresText(failures: Failure[]): string {
  const lines = failures.flatMap((f) => [`✗ ${f.name}: ${f.summary}`, ...f.detail.split("\n").slice(-DETAIL_LINES).map((l) => `  ${l}`), ""]);
  const head = `${failures.map((f) => f.name).join(", ")} failed`;
  return [head, "", ...lines, "Fix what they found, then end your turn: they review again. If one is wrong, or only the user can settle it, call stop_reviews with why."].join("\n");
}
