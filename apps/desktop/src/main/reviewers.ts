import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Review, Thread } from "../shared/types";
import type { ReviewAccess } from "./agent/context";
import { exec } from "./children";
import { defaultBranchOf, diffSince } from "./status";
import type { Store } from "./store";

/**
 * A task's reviewers (docs/design.md, A task): agents of its, made from an agent's tab (Make reviewer), that only read.
 * Whenever its other chats (its Swarm manager, its agents) have all finished and its work has changed since they last
 * reviewed it, each is given the work's changes ("Round N"), reads the task's worktree, and ends with finish_review; what
 * fails goes to its Swarm manager, which fixes it, round after round, till they pass or it's had ROUNDS of them (counted
 * again from the user's next message in the task).
 */

/** How many rounds a task's reviews go, from the user's last message in it. */
const ROUNDS = 3;
/** How much of the work's diff a reviewer's given in its message: it reads the rest in the worktree. */
const DIFF_SHOWN = 60_000;

interface Deps {
  store: Store;
  updateThread: (id: string, change: (thread: Thread) => void) => Promise<void>;
  /** Says `text` in the chat, as a message of the user's, and has it replied to. */
  say: (threadId: string, text: string) => Promise<void>;
  /** The chats with a reply going. */
  replying: () => string[];
  /** Whether a chat's last reply failed. */
  failed: (threadId: string) => boolean;
}

let deps: Deps | null = null;

export function registerReviews(given: Deps): void {
  deps = given;
}

/** The task a chat's in: its worktree, or for one on a task's branch, the task's. */
async function taskOf(thread: Thread): Promise<string | null> {
  if (!deps || !thread.worktreePath) return null;
  return (await deps.store.layout()).branches[thread.worktreePath] ?? thread.worktreePath;
}

/** The task's chats, oldest first: those in its worktree (its first, its Swarm manager), and those on its branches. */
async function chatsOf(task: string): Promise<Thread[]> {
  if (!deps) return [];
  const layout = await deps.store.layout();
  return (await deps.store.threads())
    .filter((t) => !t.archivedAt && t.worktreePath !== null && (t.worktreePath === task || layout.branches[t.worktreePath] === task))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** A reviewer's name, as its tab has it: Reviewer N, by when it was made among its task's reviewers. */
function nameOf(reviewer: Thread, chats: Thread[]): string {
  return `Reviewer ${chats.filter((t) => t.role === "reviewer").indexOf(reviewer) + 1}`;
}

/** A chat's spec as it is (Chat mode's file); else what the user first said in it. */
async function specText(thread: Thread): Promise<string> {
  if (!deps) return "";
  const file = await readFile(path.join(deps.store.dir, "specs", thread.id, "spec.md"), "utf8").catch(() => null);
  return (file ?? thread.messages.find((m) => m.role === "user")?.text ?? "").trim();
}

/** The task's work since it left its base branch (the default one), committed or not. */
async function workOf(task: string): Promise<string> {
  const base = await defaultBranchOf(task).catch(() => null);
  const since = base ? (await exec("git", ["merge-base", "HEAD", base], { cwd: task }).catch(() => null))?.stdout.trim() : null;
  return diffSince(task, since || "HEAD");
}

/** What a reviewer's reply gets: the task's worktree to read, its own instructions and the task's spec, and its verdict to give. */
export async function reviewAccess(reviewer: Thread): Promise<ReviewAccess | null> {
  if (!deps || reviewer.role !== "reviewer") return null;
  const task = await taskOf(reviewer);
  if (!task) return null;
  const root = (await chatsOf(task)).find((t) => t.worktreePath === task && !t.role);
  const { updateThread } = deps;
  return {
    cwd: task,
    instructions: await specText(reviewer),
    spec: root ? await specText(root) : "",
    record: ({ pass, summary, critique }) =>
      updateThread(reviewer.id, (t) => void (t.review = pass ? { state: "passed", summary } : { state: "failed", summary, ...(critique ? { critique } : {}) })),
  };
}

/** A chat's reply ended: its task's reviewers review, once its other chats are all done; or, a review's, what it found goes on. */
export async function replyEnded(threadId: string): Promise<void> {
  if (!deps) return;
  const thread = await deps.store.thread(threadId);
  const task = thread && (await taskOf(thread));
  if (!thread || !task) return;
  const chats = await chatsOf(task);
  // Only those that run here: one on every pull request runs there.
  const reviewers = chats.filter((t) => t.role === "reviewer" && !t.cloudBot);
  const root = chats.find((t) => t.worktreePath === task && !t.role);
  if (!root || reviewers.length === 0) return;
  const going = new Set(deps.replying());
  // A review's reply: once they're all in, what they found goes on. Any other (a reviewer answering the user too): once
  // the task's chats are all done, the work's reviewed, if it's changed.
  if (thread.role === "reviewer" && root.reviewing) await reviewed(root, chats, going);
  else if (!chats.some((t) => going.has(t.id))) await review(task, root, reviewers);
}

/** Each reviewer given the work's changes, all at once: unless nothing's changed since the last round, or it's had its rounds. */
async function review(task: string, root: Thread, reviewers: Thread[]): Promise<void> {
  const d = deps;
  if (!d || root.reviewing) return;
  const work = await workOf(task);
  if (!work.trim()) return;
  const key = createHash("sha1").update(work).digest("hex");
  const round = (root.reviewRound ?? 0) + 1;
  if (root.reviewedWork === key || round > ROUNDS) return;
  await d.updateThread(root.id, (t) => Object.assign(t, { reviewing: true, reviewedWork: key, reviewRound: round }));
  const text = `Round ${round}\n\n${askFor(work)}`;
  for (const reviewer of reviewers) await d.updateThread(reviewer.id, (t) => void (t.review = { state: "running" }));
  await Promise.all(reviewers.map((reviewer) => d.say(reviewer.id, text)));
}

/** A reviewer's done: once they all are, what failed goes to the task's Swarm manager (one that gave no verdict: none). */
async function reviewed(root: Thread, chats: Thread[], going: Set<string>): Promise<void> {
  const reviewers = chats.filter((t) => t.role === "reviewer" && !t.cloudBot);
  if (!deps || !root.reviewing || reviewers.some((r) => going.has(r.id))) return;
  await deps.updateThread(root.id, (t) => void (t.reviewing = false));
  for (const r of reviewers) if (r.review?.state === "running") await deps.updateThread(r.id, (t) => void (t.review = { state: "none" }));
  const failed = reviewers.filter((r) => r.review?.state === "failed");
  if (failed.length === 0) return;
  const found = failed
    .map((r) => (r.review?.state === "failed" ? `${nameOf(r, chats)}: ${r.review.summary}${r.review.critique ? `\n\n${r.review.critique}` : ""}` : ""))
    .join("\n\n");
  await deps.say(root.id, `Reviewers found problems (round ${root.reviewRound ?? 1})\n\n${found}\n\nFix them.`);
}

/** The user wrote in a task's chat: its reviews have their rounds again. */
export async function userWrote(threadId: string): Promise<void> {
  if (!deps) return;
  const thread = await deps.store.thread(threadId);
  const task = thread && (await taskOf(thread));
  const root = task ? (await chatsOf(task)).find((t) => t.worktreePath === task && !t.role) : undefined;
  if (root?.reviewRound) await deps.updateThread(root.id, (t) => void (t.reviewRound = 0));
}

/** What a reviewer's asked, with the work's changes: a round's, or its Swarm manager's. */
function askFor(work: string): string {
  const shown = work.length > DIFF_SHOWN ? `${work.slice(0, DIFF_SHOWN)}\n… (cut short: read the rest in the worktree)` : work;
  return `Review all the work, against the task's spec and your instructions. Its changes since it left its base branch:\n\n\`\`\`\`diff\n${shown}\n\`\`\`\`\n\nEnd with finish_review.`;
}

/** A task's reviewers, as its Swarm manager sees them: each by its tab's name, where it runs, whether it's reviewing, its last verdict and reply. */
export async function reviewersOf(task: string) {
  const chats = await chatsOf(task);
  const going = new Set(deps?.replying() ?? []);
  return chats
    .filter((t) => t.role === "reviewer")
    .map((r) => ({
      name: nameOf(r, chats),
      runs: r.cloudBot ? "on every pull request" : "here, once the other agents finish",
      reviewing: going.has(r.id),
      verdict: r.review ?? null,
      lastReply: [...r.messages].reverse().find((m) => m.role === "assistant")?.text.slice(0, 4000) ?? "",
    }));
}

/** A reviewer of the task's, by its tab's name. */
async function reviewerNamed(task: string, name: string): Promise<Thread> {
  const chats = await chatsOf(task);
  const found = chats.find((t) => t.role === "reviewer" && nameOf(t, chats) === name);
  if (!found) throw new Error(`This task has no reviewer ${name}.`);
  return found;
}

/** The Swarm manager's word to a reviewer of its: said in its chat, which it answers. */
export async function messageReviewer(task: string, name: string, text: string): Promise<void> {
  await deps?.say((await reviewerNamed(task, name)).id, text);
}

/**
 * The Swarm manager's ask, as often as it likes: its reviewers that run here (those named, else all) given the work now,
 * and once each has answered, their verdicts.
 */
export async function runReviewers(task: string, names: string[] | undefined, signal: AbortSignal, timeoutMs: number): Promise<{ name: string; verdict: Review }[]> {
  const d = deps;
  if (!d) return [];
  const chats = await chatsOf(task);
  const picked = chats.filter((t) => t.role === "reviewer" && !t.cloudBot && (!names?.length || names.includes(nameOf(t, chats))));
  if (picked.length === 0) throw new Error("No reviewer that runs here: add one with start_reviewer.");
  const work = await workOf(task);
  if (!work.trim()) throw new Error("Nothing to review yet: the task's worktree has no changes since its base branch.");
  const text = askFor(work);
  for (const r of picked) await d.updateThread(r.id, (t) => void (t.review = { state: "running" }));
  await Promise.all(picked.map((r) => d.say(r.id, text)));
  const end = Date.now() + timeoutMs;
  for (;;) {
    const now = (await Promise.all(picked.map((r) => d.store.thread(r.id)))).filter((t): t is Thread => t !== null);
    const going = new Set(d.replying());
    const answered = now.every((t) => !going.has(t.id) && (t.messages.at(-1)?.role === "assistant" || d.failed(t.id)));
    if (answered || Date.now() > end || signal.aborted) return now.map((t) => ({ name: nameOf(t, chats), verdict: t.review?.state === "running" ? { state: "none" } : (t.review ?? { state: "none" }) }));
    await new Promise((r) => setTimeout(r, 1000));
  }
}
