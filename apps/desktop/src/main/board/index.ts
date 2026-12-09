import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { ModelOf, NewTask, Routed, Target } from "../../shared/ipc";
import { MEDIUM, messageOf, type Board as BoardView, type Project, type Task } from "../../shared/model";
import type { Agents } from "../agents";
import type { Chats } from "../chats";
import { Files } from "../files";
import { createWorktree, people, removeWorktree } from "../git";
import { Helpers } from "../helpers";
import type { Store } from "../store";
import { Checks } from "./checks";
import { Prs } from "./prs";
import { Specs, withFollowup } from "./specs";
import { Swarm } from "./swarm";
import { swarmHooks } from "./swarm-hooks";
import { Tasks } from "./tasks";

const TITLE_CHARS = 120;

/** Who's who in the orgs: the person signed in, as their orgs know them (null: no one's signed in), and each org's members. */
export interface Orgs {
  me(): string | null;
  people(orgId: string): string[];
}

export interface App {
  store: Store;
  chats: Chats;
  agents: Agents;
  orgs: Orgs;
}

/**
 * The projects' boards. Starting a task makes its worktree and its swarm manager's chat, its spec
 * the first message; what follows each of the manager's turns (its review) is the checks'.
 */
export class Board {
  readonly tasks: Tasks;
  readonly files: Files;
  readonly helpers: Helpers;
  readonly prs: Prs;
  readonly checks: Checks;
  readonly specs: Specs;
  readonly swarm: Swarm;
  private readonly starting = new Set<string>();

  constructor(private readonly app: App) {
    const { chats } = app;
    this.tasks = new Tasks(app.store);
    this.files = new Files(path.join(app.store.dir, "projects"));
    this.helpers = new Helpers(app.agents);
    this.prs = new Prs({ tasks: this.tasks, helpers: this.helpers, files: this.files });
    this.checks = new Checks({ tasks: this.tasks, chats });
    this.specs = new Specs({ tasks: this.tasks, files: this.files, chats, runsHere: (task) => this.runsHere(task) });
    this.swarm = new Swarm({ tasks: this.tasks, chats, store: app.store, files: this.files });
    chats.hooks = swarmHooks({ tasks: this.tasks, checks: this.checks, chats, prs: this.prs, files: this.files, swarm: this.swarm });
  }

  async view(projectId: string): Promise<BoardView> {
    this.specs.watch(projectId);
    const project = await this.tasks.project(projectId);
    this.prs.refresh(projectId, (t) => this.runs(t, project)).catch(() => undefined);
    const [all, settings, who, docs] = await Promise.all([this.tasks.all(), this.tasks.settings(projectId), this.who(project), this.files.docs(projectId)]);
    const doc = ({ name, path: file }: { name: string; path: string }) => ({ name, path: file });
    return { projectId, org: project.orgId, tasks: all.filter((t) => t.projectId === projectId), settings, folder: this.files.folder(projectId), reviewers: docs.reviewers.map(doc), skills: docs.skills.map(doc), ...who };
  }

  /** Whether a task's agents run on this Mac, and its board's changes of it are made here: a Personal one's; an org's, its person's Mac's alone. */
  async runsHere(task: Task): Promise<boolean> {
    return this.runs(task, await this.tasks.project(task.projectId));
  }

  private runs(task: Task, project: Project): boolean {
    return !project.orgId || task.person === this.app.orgs.me();
  }

  /** Who's who on a board: an org's members (the person first), else its repo's authors. */
  private who(project: Project): Promise<{ me: string | null; people: string[] }> {
    if (!project.orgId) return people(project.path);
    return Promise.resolve({ me: this.app.orgs.me(), people: this.app.orgs.people(project.orgId) });
  }

  async create(projectId: string, input: NewTask): Promise<Task> {
    const { me } = await this.who(await this.tasks.project(projectId));
    const spec = input.spec.trim();
    const now = Date.now();
    const title = (input.title?.trim() ?? (spec.split("\n")[0] ?? "")).slice(0, TITLE_CHARS) || "Untitled task";
    // Drawn by the router already: drawn again once the spec changes.
    const task: Task = { id: randomUUID(), projectId, title, importance: input.importance ?? MEDIUM, person: me, done: false, manager: null, model: null, agents: [], cwd: null, reviewers: [], review: { state: "idle" }, round: 0, reviewed: "", results: {}, pr: { state: "none" }, createdAt: now, updatedAt: now };
    await this.specs.write(task, spec);
    await this.files.writeReviewers(task, input.reviewers ?? []);
    await this.tasks.add(task);
    if (input.start) await this.start(task.id, "");
    return task;
  }

  /** A task's worktree, and its swarm manager's chat in it, its spec (and what the user just wrote) the first message. */
  async start(id: string, text: string): Promise<void> {
    const task = await this.tasks.find(id);
    if (task.manager || this.starting.has(id)) return;
    // What it starts on, as the user wrote it: its spec, then what they wrote to start it, which its spec has too, as a follow-up.
    const original = await this.specs.read(task);
    const typed = text.trim();
    const said = [original, typed].filter(Boolean);
    if (!said.length) throw new Error("Say what it should do first: its spec is empty.");
    const model = task.model ?? (await this.model());
    this.starting.add(id);
    try {
      if (typed) await this.specs.write(task, withFollowup(original, typed));
      const cwd = await createWorktree((await this.tasks.project(task.projectId)).path, task.title);
      const chatId = randomUUID();
      // Its chat first, then the task's link to it, then the messages it starts on: the task never names a chat that isn't there.
      await this.app.chats.create({ id: chatId, taskId: id, role: "manager", title: task.title, brief: null, cwd, model }, null);
      await this.tasks.update(id, (t) => Object.assign(t, { manager: chatId, cwd }));
      // Its reviewers, each an agent that only reads, in its worktree: the project's, always, and its own.
      const briefs = [...(await this.files.docs(task.projectId)).reviewers, ...(await this.files.taskReviewers(task))];
      for (const brief of briefs) await this.swarm.addReviewer(id, { brief: { file: brief.path }, cwd, model });
      await this.app.chats.send(
        chatId,
        said.map((t) => ({ role: "user", text: t })),
      );
    } finally {
      this.starting.delete(id);
    }
  }

  /** A new agent of the task's swarm for the user to write to, at once: its chat, in a worktree of its own from the task's (the project's, before it's started), made behind it. */
  async newAgent(taskId: string): Promise<string> {
    const task = await this.tasks.find(taskId);
    const model = (task.manager ? (await this.app.chats.get(task.manager))?.model : task.model) ?? (await this.model());
    const source = task.cwd ?? (await this.tasks.project(task.projectId)).path;
    return (await this.swarm.add(taskId, { source, model })).id;
  }

  /** A chat's model, from its next turn; or, before a task's started, the one its manager will start with. */
  async pickModel(at: ModelOf, model: string): Promise<void> {
    if (at.kind === "chat") return this.app.chats.setModel(at.chatId, model);
    await this.tasks.update(at.taskId, (t) => void (t.model = model));
  }

  /** The model new chats start with: the user's pick, else the first signed-in agent's default. */
  private async model(): Promise<string> {
    const model = (await this.app.store.app.get()).model ?? (await this.app.agents.defaultModel());
    if (!model) throw new Error("No agent is signed in: sign in to Claude Code, Codex or Antigravity first.");
    return model;
  }

  /** Deletes a task: its reviews stopped, its agents deleted, its manager's chat, its worktree and its folder gone. */
  async remove(id: string): Promise<void> {
    const task = await this.tasks.find(id);
    this.checks.stop(id);
    for (const chat of [...task.agents, ...task.reviewers]) await this.swarm.remove(chat);
    if (task.manager) {
      this.app.chats.stop(task.manager);
      await this.app.store.deleteChat(task.manager);
    }
    if (task.cwd) {
      await removeWorktree((await this.tasks.project(task.projectId)).path, task.cwd).catch((error: unknown) => {
        console.error("A worktree wasn't removed.", { error });
      });
    }
    await rm(this.files.taskFolder(task), { recursive: true, force: true });
    await this.tasks.remove(task);
  }

  /** What's typed into the board's box: a new task (started, if asked), or more of a task's spec. */
  async route(projectId: string, asked: { text: string; start: boolean }): Promise<Routed> {
    const all = (await this.tasks.all()).filter((t) => t.projectId === projectId && !t.done);
    // Only the person's own: what's typed never goes to another person's task.
    const open = (await Promise.all(all.map(async (t) => ((await this.runsHere(t)) ? [t] : [])))).flat();
    const routed = await this.helpers.route(asked.text, await Promise.all(open.map(async (t) => ({ id: t.id, title: t.title, spec: await this.specs.read(t) }))));
    if (routed.kind === "update") {
      await this.specs.add(routed.taskId, routed.text);
      return { taskId: routed.taskId, title: (await this.tasks.find(routed.taskId)).title, action: "updated", error: null };
    }
    const task = await this.create(projectId, { title: routed.title, spec: asked.text, importance: routed.importance });
    // Added either way: one that couldn't start stays in the backlog, saying why.
    const error = asked.start ? await this.start(task.id, "").then(() => null, messageOf) : null;
    return { taskId: task.id, title: task.title, action: asked.start && !error ? "started" : "added", error };
  }

  /** What's written to a swarm's manager is more of its spec; to one of its agents, for it alone. */
  async send(chatId: string, text: string): Promise<void> {
    const task = (await this.tasks.all()).find((t) => t.manager === chatId);
    await (task ? this.specs.add(task.id, text) : this.app.chats.send(chatId, { role: "user", text }));
  }

  /** Where a target is on disk; merge-rules.md made if it doesn't exist yet. */
  async where(target: Target): Promise<string> {
    switch (target.kind) {
      case "spec":
        return this.files.specPath(await this.tasks.find(target.taskId));
      case "worktree":
        await this.swarm.ready(target.chatId);
        return (await this.app.chats.get(target.chatId))?.cwd ?? Promise.reject(new Error("That chat is gone."));
      case "doc":
        return path.resolve(target.path).startsWith(this.files.folder(target.projectId)) ? target.path : Promise.reject(new Error("That file isn't the project's."));
      case "merge-rules":
        await this.files.rules(target.projectId);
        return this.files.rulesPath(target.projectId);
    }
  }
}
