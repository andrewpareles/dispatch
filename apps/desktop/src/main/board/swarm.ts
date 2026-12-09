import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { messageOf, type Chat, type Task } from "../../shared/model";
import type { Chats } from "../chats";
import type { Files } from "../files";
import { makeWorktree, planWorktree, removeWorktree } from "../git";
import type { Store } from "../store";
import type { Tasks } from "./tasks";

/** A reviewer's instructions: its file (the project's, or one of the task's own), or what to write in a new one. */
type Brief = { file: string } | { instructions: string };

interface NewAgent {
  /** What its worktree branches from: its task's worktree, or the project's checkout before the task's started. */
  source: string;
  model: string;
}

/**
 * A swarm's agents, each a chat in a worktree of its own. A new one is there at once, its worktree made behind it, which
 * takes seconds: its turns, its changes and its open button wait for it.
 */
export class Swarm {
  /** Worktrees still being made, by their agent's chat. One that failed stays, so what waits on it hears why. */
  private readonly making = new Map<string, Promise<void>>();
  /** New agents come one at a time, each named after the last. */
  private adding: Promise<unknown> = Promise.resolve();

  constructor(private readonly board: { tasks: Tasks; chats: Chats; store: Store; files: Files }) {}

  /** A new agent of a task: its chat, and its branch (null: it works in `source`, which has no commit to branch from). */
  add(taskId: string, agent: NewAgent): Promise<{ id: string; name: string; branch: string | null }> {
    const added = this.adding.then(() => this.addNow(taskId, agent));
    this.adding = added.catch(() => undefined);
    return added;
  }

  /** Resolves once the agent's worktree is made; rejects with why, if it couldn't be. */
  async ready(chatId: string): Promise<void> {
    try {
      await this.making.get(chatId);
    } catch (error) {
      throw new Error(`Its worktree couldn't be made: ${messageOf(error)}`);
    }
  }

  /** A reviewer of a task, "Reviewer N": a chat that only reads, in the task's worktree, given the spec and its instructions (its file) each turn. */
  addReviewer(taskId: string, reviewer: { brief: Brief; cwd: string; model: string }): Promise<{ id: string; name: string }> {
    const added = this.adding.then(() => this.addReviewerNow(taskId, reviewer));
    this.adding = added.catch(() => undefined);
    return added;
  }

  private async addReviewerNow(taskId: string, reviewer: { brief: Brief; cwd: string; model: string }): Promise<{ id: string; name: string }> {
    const { tasks, chats, files } = this.board;
    const task = await tasks.find(taskId);
    const name = await this.nextName(task.reviewers, "Reviewer");
    const brief = "file" in reviewer.brief ? reviewer.brief.file : await files.writeReviewer(task, { name, instructions: reviewer.brief.instructions });
    const id = randomUUID();
    await chats.create({ id, taskId, role: "reviewer", title: name, brief, cwd: reviewer.cwd, model: reviewer.model }, null);
    await tasks.update(taskId, (t) => void t.reviewers.push(id));
    return { id, name };
  }

  /** Deletes an agent (stopped, out of its task, its chat gone, and its worktree and branch) or a reviewer (its own instructions too). */
  async remove(chatId: string): Promise<void> {
    const { tasks, chats, store } = this.board;
    const chat = await chats.get(chatId);
    if (!chat || chat.role === "manager") return;
    chats.stop(chatId);
    await chats.whenIdle(chatId);
    const task = await tasks.update(chat.taskId, (t) => Object.assign(t, { agents: t.agents.filter((id) => id !== chatId), reviewers: t.reviewers.filter((id) => id !== chatId) }));
    await store.deleteChat(chatId);
    if (chat.role === "reviewer") return this.forgetBrief(chat, task);
    // One still being made is removed once it's there.
    await this.making.get(chatId)?.catch(() => undefined);
    this.making.delete(chatId);
    if (chat.cwd === task.cwd) return;
    await removeWorktree((await tasks.project(task.projectId)).path, chat.cwd).catch((error: unknown) => {
      console.error("An agent's worktree wasn't removed.", { error });
    });
  }

  /** A reviewer's instructions, if they're its task's own (the project's stay, for its other tasks). */
  private async forgetBrief(chat: Chat, task: Task): Promise<void> {
    if (chat.brief?.startsWith(this.board.files.taskFolder(task))) await rm(chat.brief, { force: true });
  }

  private async addNow(taskId: string, agent: NewAgent): Promise<{ id: string; name: string; branch: string | null }> {
    const { tasks, chats } = this.board;
    const task = await tasks.find(taskId);
    const name = await this.nextName(task.agents, "Agent");
    const plan = await planWorktree(agent.source, `${task.title} ${name}`);
    const id = randomUUID();
    // Its chat first, then the task's link to it: the task never names a chat that isn't there.
    await chats.create({ id, taskId, role: "agent", title: name, brief: null, cwd: plan?.path ?? agent.source, model: agent.model }, null);
    await tasks.update(taskId, (t) => void t.agents.push(id));
    if (plan) {
      const making = makeWorktree(agent.source, plan);
      this.making.set(id, making);
      making.then(
        () => this.making.delete(id),
        (error: unknown) => {
          console.error("An agent's worktree wasn't made.", { error });
        },
      );
    }
    return { id, name, branch: plan?.branch ?? null };
  }

  /** "Agent N" or "Reviewer N": N one more than the last of `chats` so named. */
  private async nextName(chats: string[], kind: "Agent" | "Reviewer"): Promise<string> {
    const names = await Promise.all(chats.map(async (id) => (await this.board.chats.get(id))?.title ?? ""));
    const numbered = new RegExp(`^${kind} (\\d+)$`);
    const numbers = names.map((name) => {
      const [, n = "0"] = numbered.exec(name) ?? [];
      return Number(n);
    });
    return `${kind} ${String(Math.max(0, ...numbers) + 1)}`;
  }
}
