/**
 * Dispatch's data, the main process's and the window's alike. A project has a board of tasks; a
 * task has a spec (a Markdown file), and once it's started a swarm: its manager's chat and its
 * agents' chats, each a conversation with a coding agent in the task's own worktree. Reviewers
 * (Markdown files) review the manager's changes; tests check them; skills (Markdown files) say how
 * to work.
 */

export type Importance = 0 | 1 | 2 | 3;
export const URGENT: Importance = 0;
export const HIGH: Importance = 1;
export const MEDIUM: Importance = 2;
export const LOW: Importance = 3;
export const IMPORTANCES: readonly Importance[] = [URGENT, HIGH, MEDIUM, LOW];
export const IMPORTANCE = ["Urgent", "High", "Medium", "Low"] as const;

export interface Project {
  id: string;
  name: string;
  path: string;
  /** The org it's shared with; null: Personal, on this Mac alone. */
  orgId: string | null;
}

// ---- Chats

export type ToolState = "running" | "done" | "failed";

export type Part =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  /** `summary`: what it's called on, in a line (its command, its file). */
  | { type: "tool"; id: string; name: string; dispatch: boolean; summary: string; state: ToolState; output: string };

export type Message =
  | { role: "user"; id: string; at: number; text: string }
  /** The app's to the agent: what its reviewers found. */
  /** The app's: what its reviewers found, or the user's edit of its spec (spec.md) as it reads now. */
  | { role: "app"; id: string; at: number; text: string; about: "review" | "spec" }
  | { role: "agent"; id: string; at: number; parts: Part[]; error: string | null };

export interface Chat {
  id: string;
  taskId: string;
  /** A swarm's manager, one of its agents, or one of its reviewers (an agent that only reads, and reviews all the work). */
  role: "manager" | "agent" | "reviewer";
  title: string;
  /** A reviewer's instructions: its Markdown file, the task's own or the project's. */
  brief: string | null;
  cwd: string;
  /** The agent and its model: "claude-code:opus". */
  model: string;
  /** The agent's own conversation, which its next turn resumes. */
  session: string | null;
  messages: Message[];
}

// ---- The board

/** A command that passes or fails the same way each time: its name says what it is ("Lint", "Unit tests"). */
export interface Test {
  id: string;
  name: string;
  command: string;
  on: boolean;
}

/** A Markdown file of the project's (a reviewer, a skill): its name (its first heading, else its file's) and its path. */
export interface Doc {
  name: string;
  path: string;
}

export type Merge = "off" | "tests" | "rules";

export interface Settings {
  tests: Test[];
  detected: boolean;
  /** How pull requests merge: by hand, once their tests pass, or as merge-rules.md allows. */
  merge: Merge;
  /** Its swarm manager makes the pull request once the task's review passes, without being asked. */
  autoPr: boolean;
  /** Rounds of failures a manager gets to fix before it's the user's turn. */
  rounds: number;
}

export type Result =
  | { state: "running" }
  | { state: "passed"; summary: string }
  | { state: "failed"; summary: string; detail: string }
  | { state: "error"; summary: string };

/** Where a task's review is. Whenever its swarm finishes a turn that changed the work, its reviewers review it; what fails goes to its manager, round after round. */
export type ReviewState =
  /** None is going on and no verdict stands: none has run yet, the last was stopped partway, or the user has written to its manager since. */
  | { state: "idle" }
  /** Its reviewers are reviewing the work. */
  | { state: "running" }
  /** A reviewer failed it: its manager is fixing what they found, and they review again once it's done. */
  | { state: "fixing" }
  /** No reviewer failed it (one that gave no verdict doesn't count). */
  | { state: "passed" }
  /** Its manager stopped the reviews, saying why: they don't run again until the user writes to it. */
  | { state: "stopped"; reason: string }
  /** Still failing after the project's rounds: the reviews don't run again until the user writes to its manager. */
  | { state: "exhausted" };

export type Pr = { state: "none" } | { state: "open"; number: number; url: string };

export interface Task {
  id: string;
  projectId: string;
  title: string;
  importance: Importance;
  person: string | null;
  done: boolean;
  /** Its swarm manager's chat, once it's started. */
  manager: string | null;
  /** The model its manager starts with, picked before it's started; null: the app's model for new tasks. */
  model: string | null;
  /** Its agents' chats, as they were started (by its manager, or by the user's +), each in a worktree of its own. */
  agents: string[];
  /** Its worktree, its manager's, once it's started. */
  cwd: string | null;
  /** Its reviewers' chats: the project's, made as it starts, and those its manager adds. Each reviews all the work against its spec and its own instructions. */
  reviewers: string[];
  review: ReviewState;
  /** Rounds of failures sent to its manager since the user last wrote to it. */
  round: number;
  /** Its changes when they were last reviewed, as a hash. */
  reviewed: string;
  /** Each test's and reviewer's last result: by the test's ID, or the reviewer's chat. */
  results: Record<string, Result>;
  pr: Pr;
  createdAt: number;
  updatedAt: number;
}

export interface Board {
  projectId: string;
  /** The org the project's shared with; null: Personal. Its tasks are read-only to all but their person. */
  org: string | null;
  tasks: Task[];
  settings: Settings;
  /** The project's own folder: its reviewers, skills, merge rules, and its tasks' specs, as Markdown files. */
  folder: string;
  reviewers: Doc[];
  skills: Doc[];
  /** People to give tasks to: the user first, then the repo's authors (an org's: its members). */
  people: string[];
  me: string | null;
}

// ---- What's live: chats replying, requests waiting, AIs working

export interface Question {
  question: string;
  options: string[];
}

/** An approval's `callId` is the tool call it's for, where the agent says. */
export type Request =
  | { kind: "approval"; id: string; chatId: string; callId: string | null; tool: string; summary: string }
  | { kind: "questions"; id: string; chatId: string; questions: Question[] };

export type Answer = { kind: "approval"; allow: boolean } | { kind: "questions"; answers: Record<string, string> } | { kind: "skip" };

export interface Ai {
  id: string;
  kind: "manager" | "agent" | "reviewer" | "router" | "writer";
  label: string;
  startedAt: number;
  /** The last thing it said or did, a line. */
  last: string;
  chatId: string | null;
  taskId: string | null;
}

export interface Live {
  replying: string[];
  /** Chats whose last turn failed. */
  failed: string[];
  requests: Request[];
  ais: Ai[];
}

// ---- A task's status, as the board groups it

export type Status = "needs-you" | "working" | "reviewing" | "ready" | "pr" | "backlog" | "done";
export const STATUSES: readonly { status: Status; label: string }[] = [
  { status: "needs-you", label: "Needs you" },
  { status: "working", label: "Working" },
  { status: "reviewing", label: "Reviewing" },
  { status: "ready", label: "Ready" },
  { status: "pr", label: "In PR" },
  { status: "backlog", label: "Backlog" },
  { status: "done", label: "Done" },
];

/** A task's chats: its manager's, then its agents'. */
export function chatsOf(task: Task): string[] {
  return task.manager === null ? task.agents : [task.manager, ...task.agents];
}

/** Where a task is, as the board groups it, and why it needs the user, if it does. */
export function statusOf(task: Task, live: Live): { status: Status; why: string | null } {
  const chats = chatsOf(task);
  const mine = (chatId: string) => chats.includes(chatId);
  const failed: { status: Status; why: string | null } | null = live.failed.some(mine) ? { status: "needs-you", why: "Its last turn failed" } : null;
  if (task.done) return { status: "done", why: null };
  if (live.requests.some((r) => mine(r.chatId))) return { status: "needs-you", why: "Waiting on you" };
  if (live.replying.some(mine)) return { status: "working", why: null };
  // Not started until its manager is: an agent the user made before then leaves it in the backlog once it's idle.
  if (task.manager === null) return failed ?? { status: "backlog", why: null };
  return reviewStatus(task) ?? failed ?? { status: task.pr.state === "open" ? "pr" : "ready", why: null };
}

function reviewStatus(task: Task): { status: Status; why: string | null } | null {
  switch (task.review.state) {
    case "running":
      return { status: "reviewing", why: null };
    case "fixing":
      return { status: "working", why: null };
    case "stopped":
      return { status: "needs-you", why: "Reviews stopped" };
    case "exhausted":
      return { status: "needs-you", why: "Review still failing" };
    case "idle":
    case "passed":
      return null;
  }
}

const ID_RADIX = 36;
const ID_CHARS = 8;
const ROUNDS = 4;

export function newId(): string {
  return Math.random()
    .toString(ID_RADIX)
    .slice(2, 2 + ID_CHARS);
}

export const DEFAULT_SETTINGS: Settings = { tests: [], detected: false, merge: "off", autoPr: false, rounds: ROUNDS };

/** An error's message, for the user. */
export function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
