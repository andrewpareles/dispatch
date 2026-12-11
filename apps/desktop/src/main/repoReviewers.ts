import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RepoReviewer, Thread } from "../shared/types";
import { deleteBot, newBot } from "./cloud";
import { serialized } from "./layout";
import { origin } from "./origin";
import { specPath } from "./specFiles";
import { readJson, writeJson, type Store } from "./store";

/** A reviewer agent in a swarm: a chat in its worktree, beside its manager, its instructions its spec. */
export async function makeReviewer(store: Store, manager: Thread, instructions: string, saved?: RepoReviewer): Promise<Thread> {
  const id = randomUUID();
  const file = specPath(store.dir, id);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${instructions.trim()}\n`);
  const now = Date.now();
  const thread: Thread = {
    id,
    projectId: manager.projectId,
    worktreePath: manager.worktreePath,
    worktreeLabel: manager.worktreeLabel,
    title: "Reviewer",
    createdAt: now,
    updatedAt: now,
    model: manager.model,
    mode: "legacy",
    role: "reviewer",
    ...(saved ? { repoReviewer: saved.id, ...(saved.runs.kind === "pr" ? { cloudBot: saved.runs.bot } : {}) } : {}),
    ...(await origin()),
    messages: [],
  };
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
 * The projects' reviewers saved to their repos (repo-reviewers.json): each a reviewer agent in every swarm of its project's
 * (a tab there, made as the swarm is), running there once the swarm's other agents finish, or on every pull request (its
 * bot in the team's cloud, which Andrew's runner reads).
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

  /** Saved, from a swarm's reviewer (`from`, then one of its) or from words alone; every other swarm of the project's gets it. */
  async add(input: { projectId: string; name: string; instructions: string; runs: "local" | "pr" }, from?: Thread): Promise<void> {
    const runs: RepoReviewer["runs"] = input.runs === "pr" ? { kind: "pr", bot: await newBot(input.projectId, input.name, input.instructions) } : { kind: "local" };
    const saved: RepoReviewer = { id: randomUUID(), projectId: input.projectId, name: input.name, instructions: input.instructions, runs };
    await this.edit((all) => [...all, saved]);
    if (from) await this.link(from.id, saved);
    for (const manager of await swarmManagers(this.store, input.projectId)) if (manager.worktreePath !== from?.worktreePath) await makeReviewer(this.store, manager, saved.instructions, saved);
  }

  /** One saved before, running now as `runs` says: its bot made or gone, and each swarm's copy running so. */
  async setRuns(id: string, runs: "local" | "pr"): Promise<void> {
    const saved = (await this.list()).find((r) => r.id === id);
    if (!saved || saved.runs.kind === runs) return;
    if (saved.runs.kind === "pr") await deleteBot(saved.runs.bot).catch(() => {});
    const next: RepoReviewer = { ...saved, runs: runs === "pr" ? { kind: "pr", bot: await newBot(saved.projectId, saved.name, saved.instructions) } : { kind: "local" } };
    await this.edit((all) => all.map((r) => (r.id === id ? next : r)));
    for (const t of await this.copies(id)) await this.link(t.id, next);
  }

  /** Taken off its repo: its bot gone; its swarms' copies that never ran go, the others stay theirs alone. */
  async remove(id: string): Promise<void> {
    const saved = (await this.list()).find((r) => r.id === id);
    if (!saved) return;
    if (saved.runs.kind === "pr") await deleteBot(saved.runs.bot).catch(() => {});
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

  /** A new swarm's: a copy of each of its project's. */
  async forNewSwarm(manager: Thread): Promise<void> {
    for (const saved of (await this.list()).filter((r) => r.projectId === manager.projectId)) await makeReviewer(this.store, manager, saved.instructions, saved);
  }

  private async copies(id: string): Promise<Thread[]> {
    return (await this.store.threads()).filter((t) => t.repoReviewer === id);
  }

  private link(threadId: string, saved: RepoReviewer): Promise<void> {
    return this.updateThread(threadId, (t) => {
      t.repoReviewer = saved.id;
      if (saved.runs.kind === "pr") t.cloudBot = saved.runs.bot;
      else delete t.cloudBot;
    });
  }
}
