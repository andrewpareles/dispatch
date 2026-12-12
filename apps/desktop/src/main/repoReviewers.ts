import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RepoReviewer, Thread } from "../shared/types";
import { deleteBot, newBot } from "./cloud";
import { serialized } from "./layout";
import { userMessage } from "./messages";
import { origin } from "./origin";
import { specPath } from "./specFiles";
import { readJson, writeJson, type Store } from "./store";

type Runs = RepoReviewer["runs"]["kind"];

/** A swarm's copy of a saved reviewer: which it is, and its bot if it runs on every pull request. */
const linkOf = (saved: RepoReviewer) => ({ repoReviewer: saved.id, ...(saved.runs.kind === "pr" && { cloudBot: saved.runs.bot }) });
const runsAs = async (r: Pick<RepoReviewer, "projectId" | "name" | "instructions">, runs: Runs): Promise<RepoReviewer["runs"]> =>
  runs === "pr" ? { kind: "pr", bot: await newBot(r.projectId, r.name, r.instructions) } : { kind: "local" };
const dropBot = async (r: RepoReviewer) => {
  if (r.runs.kind === "pr") await deleteBot(r.runs.bot).catch(() => {});
};

/** A reviewer agent in a swarm: a chat in its worktree, beside its manager, its instructions its spec. */
export async function makeReviewer(store: Store, manager: Thread, instructions: string, saved?: RepoReviewer): Promise<Thread> {
  const id = randomUUID();
  const file = specPath(store.dir, id);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${instructions.trim()}\n`);
  const now = Date.now();
  const { projectId, worktreePath, worktreeLabel, model } = manager;
  const made = { id, projectId, worktreePath, worktreeLabel, title: "Reviewer", createdAt: now, updatedAt: now, mode: "legacy" as const, role: "reviewer" as const };
  // What it checks: its first message, as a task's is (and its spec file, which its reviews read).
  const messages = instructions.trim() ? [userMessage(instructions.trim(), [], now, [])] : [];
  const thread: Thread = { ...made, ...(model === undefined ? {} : { model }), ...(saved && linkOf(saved)), ...(await origin()), messages };
  await store.saveThread(thread);
  return thread;
}

/** A project's swarms going on: each its manager, its worktree's first chat with no role (not an agent's branch's, nor archived). */
export async function swarmManagers(store: Store, projectId: string | null): Promise<Thread[]> {
  const [threads, layout] = await Promise.all([store.threads(), store.layout()]);
  const managers = new Map<string, Thread>();
  for (const t of [...threads].sort((a, b) => a.createdAt - b.createdAt)) {
    const where = t.worktreePath;
    if (t.projectId !== projectId || !where || t.role || t.archivedAt || t.unassigned) continue;
    if (Object.hasOwn(layout.branches, where) || layout.archivedWorktrees.includes(where) || managers.has(where)) continue;
    managers.set(where, t);
  }
  return [...managers.values()];
}

/**
 * Reviewers saved to their projects' repos (repo-reviewers.json): each one copied into every swarm of its project (made as the
 * swarm is), running there once its other agents finish, or on every pull request (its bot in the cloud).
 */
export class RepoReviewers {
  constructor(
    private readonly store: Store,
    private readonly updateThread: (id: string, change: (thread: Thread) => void) => Promise<void>,
  ) {}

  private get file(): string {
    return path.join(this.store.dir, "repo-reviewers.json");
  }

  async list(): Promise<RepoReviewer[]> {
    return (await readJson<RepoReviewer[]>(this.file)) ?? [];
  }

  private edit(change: (all: RepoReviewer[]) => RepoReviewer[]): Promise<void> {
    return serialized(async () => writeJson(this.file, change(await this.list())));
  }

  /** Saved, from a swarm's reviewer (`from`, which becomes a copy) or from words alone; every other swarm of the project's gets a copy. */
  async add(input: { projectId: string; name: string; instructions: string; runs: Runs }, from?: Thread): Promise<void> {
    const saved: RepoReviewer = { id: randomUUID(), projectId: input.projectId, name: input.name, instructions: input.instructions, runs: await runsAs(input, input.runs) };
    // Its copy linked first: once the list has it, its copy says so.
    if (from) await this.link(from.id, saved);
    await this.edit((all) => [...all, saved]);
    for (const manager of await swarmManagers(this.store, input.projectId)) if (manager.worktreePath !== from?.worktreePath) await makeReviewer(this.store, manager, saved.instructions, saved);
  }

  /** Its bot made or gone, and each copy running so. */
  async setRuns(id: string, runs: Runs): Promise<void> {
    const saved = (await this.list()).find((r) => r.id === id);
    if (!saved || saved.runs.kind === runs) return;
    await dropBot(saved);
    const next: RepoReviewer = { ...saved, runs: await runsAs(saved, runs) };
    await this.edit((all) => all.map((r) => (r.id === id ? next : r)));
    for (const t of await this.copies(id)) await this.link(t.id, next);
  }

  /** Taken off its repo: its bot gone; its copies that never ran go, the others stay theirs alone. */
  async remove(id: string): Promise<void> {
    const saved = (await this.list()).find((r) => r.id === id);
    if (!saved) return;
    await dropBot(saved);
    await this.edit((all) => all.filter((r) => r.id !== id));
    for (const t of await this.copies(id)) {
      if (t.messages.length === 0) await this.store.deleteThread(t.id);
      else
        await this.updateThread(t.id, (thread) => {
          delete thread.repoReviewer;
          delete thread.cloudBot;
        });
    }
  }

  async forNewSwarm(manager: Thread): Promise<void> {
    for (const saved of (await this.list()).filter((r) => r.projectId === manager.projectId)) await makeReviewer(this.store, manager, saved.instructions, saved);
  }

  private async copies(id: string): Promise<Thread[]> {
    return (await this.store.threads()).filter((t) => t.repoReviewer === id);
  }

  private link(threadId: string, saved: RepoReviewer): Promise<void> {
    return this.updateThread(threadId, (t) => {
      delete t.cloudBot;
      Object.assign(t, linkOf(saved));
    });
  }
}
