import type { BrowserWindow } from "electron";
import { randomUUID } from "node:crypto";
import { chatLink } from "../shared/chatLinks";
import type { Thread } from "../shared/types";
import { track } from "./analytics";
import { createWorktree, listWorktrees } from "./git";
import { serialized } from "./layout";
import { branchName, userMessage } from "./messages";
import { pendingRequests } from "./requests";
import type { Store } from "./store";
import { clip } from "./tasks";
import { exec } from "./children";
import { emit } from "./ipc";
import { origin } from "./origin";
import { makeReviewer } from "./repoReviewers";
import { messageReviewer, reviewersOf, runReviewers } from "./reviewers";


/** A task's branch, as the task's agent sees it. */
export interface BranchInfo {
  branch: string;
  worktree: string;
  /** Its chat's name, which its tab shows. */
  chat: string;
  /** Its chat as a link, for what the task's agent tells the user of it (see chatLink); null with no chat. */
  link: string | null;
  /** working: its agent's replying (or about to); waiting: on the user; done: it's said its last; failed: its reply couldn't go on (no key, an error). */
  state: "working" | "waiting" | "done" | "failed";
  /** Its agent's last reply. */
  lastReply: string;
  /** Commits on it that the task's branch doesn't have yet. */
  commitsAhead: number;
  /** Files changed and not committed. */
  uncommitted: number;
}

/** What a task's agent can do with its branches: each a worktree off its own, with an agent working there. */
export interface BranchAccess {
  start: (title: string, prompt: string) => Promise<{ branch: string; worktree: string; link: string }>;
  /** A reviewer agent of the task's, in its worktree, from what it checks. */
  reviewer: (instructions: string) => Promise<{ link: string }>;
  reviewers: () => ReturnType<typeof reviewersOf>;
  runReviewers: (names: string[] | undefined, signal: AbortSignal, timeoutMs: number) => ReturnType<typeof runReviewers>;
  messageReviewer: (name: string, text: string) => Promise<void>;
  list: () => Promise<BranchInfo[]>;
  message: (branch: string, text: string) => Promise<void>;
}

interface TaskOptions {
  store: Store;
  /** The project's repository, and the task's worktree in it. */
  repo: string;
  task: string;
  projectId: string;
  /** The model the task's chat uses, for its branches' chats. */
  model: string | undefined;
  window: BrowserWindow | null;
  replying: () => string[];
  /** Whether a chat's last reply failed. */
  failed: (threadId: string) => boolean;
  onChange: () => void;
}

/** Whether a worktree is a branch a task started: it can't start branches of its own. */
export async function isTaskBranch(store: Store, worktree: string): Promise<boolean> {
  return Object.hasOwn((await store.layout()).branches, worktree);
}

/** A task's branches: started off its worktree's last commit, each with a chat whose agent works there. */
export function taskBranches({ store, repo, task, projectId, model, replying, failed, onChange }: TaskOptions): BranchAccess {
  const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 })).stdout;
  /** The window replies in a chat as it's saved: the branch's first reply, or one to a message sent it. */
  const reply = (threadId: string) => {
    onChange();
    emit("chat:reply", threadId);
  };
  const branches = async () => {
    const layout = await store.layout();
    const mine = new Set(Object.entries(layout.branches).flatMap(([branch, of]) => (of === task ? [branch] : [])));
    return (await listWorktrees(repo)).filter((w) => mine.has(w.path));
  };
  const chatsIn = async (worktree: string) =>
    (await store.threads()).filter((t) => t.worktreePath === worktree && !t.archivedAt).sort((a, b) => b.updatedAt - a.updatedAt);

  return {
    async start(title, prompt) {
      const worktree = await createWorktree(repo, branchName(title), await store.worktreesFolder(), task);
      await serialized(async () => {
        const layout = await store.layout();
        layout.branches[worktree.path] = task;
        await store.saveLayout(layout);
      });
      const now = Date.now();
      const thread: Thread = {
        id: randomUUID(),
        projectId,
        worktreePath: worktree.path,
        worktreeLabel: worktree.label,
        title: title.split("\n")[0].trim().slice(0, 80),
        createdAt: now,
        updatedAt: now,
        model,
        mode: "legacy",
        role: "agent",
        ...(await origin()),
        messages: [userMessage(prompt, [], now, [])],
      };
      await store.saveThread(thread);
      track("branch_started");
      reply(thread.id);
      return { branch: worktree.label, worktree: worktree.path, link: chatLink(thread.title, thread.id) };
    },

    async reviewer(instructions) {
      const manager = (await chatsIn(task)).find((t) => !t.role);
      if (!manager) throw new Error("This task has no Swarm manager.");
      const made = await makeReviewer(store, manager, instructions);
      onChange();
      return { link: chatLink("Reviewer", made.id) };
    },
    reviewers: () => reviewersOf(task),
    runReviewers: (names, signal, timeoutMs) => runReviewers(task, names, signal, timeoutMs),
    messageReviewer: (name, text) => messageReviewer(task, name, text),

    async list() {
      const busy = new Set(replying());
      const waiting = new Set(pendingRequests().map((r) => r.threadId));
      return Promise.all(
        (await branches()).map(async (w): Promise<BranchInfo> => {
          const chats = await chatsIn(w.path);
          const last = chats[0];
          const unanswered = chats.filter((c) => c.messages.at(-1)?.role === "user");
          const state = chats.some((c) => waiting.has(c.id))
            ? "waiting"
            : chats.some((c) => busy.has(c.id)) || unanswered.some((c) => !failed(c.id))
              ? "working"
              : unanswered.length > 0
                ? "failed"
                : "done";
          const [ahead, status] = await Promise.all([
            git(task, "rev-list", "--count", `HEAD..${w.branch ?? w.label}`).catch(() => "0"),
            git(w.path, "status", "--porcelain").catch(() => ""),
          ]);
          return {
            branch: w.label,
            worktree: w.path,
            chat: last?.title ?? "",
            link: last ? chatLink(last.title, last.id) : null,
            state,
            lastReply: clip([...(last?.messages ?? [])].reverse().find((m) => m.role === "assistant")?.text ?? "", 4000),
            commitsAhead: Number(ahead.trim()) || 0,
            uncommitted: status.split("\n").filter(Boolean).length,
          };
        }),
      );
    },

    async message(branch, text) {
      const worktree = (await branches()).find((w) => w.label === branch || w.branch === branch || w.path === branch);
      if (!worktree) throw new Error(`This task has no branch ${branch}.`);
      const chat = (await chatsIn(worktree.path))[0];
      if (!chat) throw new Error(`${branch} has no chat to message.`);
      if (replying().includes(chat.id)) throw new Error(`${branch}'s agent is still working: wait for it, then message it.`);
      const now = Date.now();
      await store.saveThread({ ...chat, updatedAt: now, messages: [...chat.messages, userMessage(text, [], now, chat.messages)] });
      reply(chat.id);
    },
  };
}
