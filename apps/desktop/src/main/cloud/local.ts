import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Chat, Project } from "../../shared/model";
import type { Files } from "../files";
import type { Store } from "../store";
import type { Outbox } from "./outbox";
import { chatToCloud, json, type Upsert } from "./rows";

/** A reply changes its chat's last messages; the others go up once. */
const LATEST = 2;

/** Whose a task is: its org's, and whether it's this Mac's person's (whose app alone writes it). */
export interface Owner {
  org: string;
  mine: boolean;
}

interface Here {
  store: Store;
  files: Files;
  outbox: Outbox;
  owner: (taskId: string) => Promise<Owner | null>;
  /** The org a project's shared with, if it's one of the person's. */
  orgOf: (projectId: string) => Promise<string | null>;
  remoteOf: (repo: string) => Promise<string | null>;
}

/** Logs what didn't go up, rather than leaving it unseen. */
function logged(work: Promise<void>): void {
  work.catch((error: unknown) => {
    console.error("A change here wasn't queued for the cloud.", { error });
  });
}

/**
 * What changes here, queued to go up: an org's projects (where they're on this Mac), settings and files for every task
 * (anyone's to change, the last change winning); and this Mac's person's tasks, their chats and their files.
 */
export class Local {
  private readonly folders = new Map<string, () => void>();
  private readonly sent = new Map<string, Owner & { parent: string }>();
  private stops: (() => void)[] = [];

  constructor(private readonly here: Here) {}

  /** From now on, what changes goes up; and what's here now that's the cloud's, as it may have changed while the app was closed. */
  start(): void {
    const { store } = this.here;
    this.stops = [store.projects.watch(() => logged(this.projects())), store.tasks.watch(() => logged(this.boards())), store.watchChats((id, chat) => logged(this.chat(id, chat)))];
    logged(this.everything());
  }

  stop(): void {
    for (const stop of [...this.stops, ...this.folders.values()]) stop();
    this.stops = [];
    this.folders.clear();
    this.sent.clear();
  }

  private async everything(): Promise<void> {
    await this.projects();
    await this.boards();
    const { store } = this.here;
    for (const task of (await store.tasks.get()).tasks) {
      if (!(await this.here.owner(task.id))?.mine) continue;
      for (const id of [task.manager, ...task.agents, ...task.reviewers]) if (id) await this.chat(id, await store.chat(id).get());
    }
    for (const project of await this.shared()) {
      const files = await readdir(this.here.files.folder(project.id), { recursive: true }).catch(() => []);
      for (const file of files) await this.doc(project.id, path.join(this.here.files.folder(project.id), file));
    }
  }

  /** The projects shared with the person's orgs. */
  private async shared(): Promise<Project[]> {
    const projects = await this.here.store.projects.get();
    const shared = await Promise.all(projects.map(async (p) => ((await this.here.orgOf(p.id)) ? [p] : [])));
    return shared.flat();
  }

  /** Each shared project that's on this Mac (else it's as the cloud has it), and its folder, watched. */
  private async projects(): Promise<void> {
    for (const project of await this.shared()) {
      this.watch(project.id);
      if (!project.path || !project.orgId) continue;
      const row: Upsert<"projects"> = { id: project.id, org_id: project.orgId, name: project.name, remote: await this.here.remoteOf(project.path), deleted: false };
      this.here.outbox.queue("projects", { key: `projects:${project.id}`, make: () => Promise.resolve(row) });
    }
  }

  /** Each shared project's settings, and the person's tasks; a task of theirs that's gone, gone from the cloud too. */
  private async boards(): Promise<void> {
    const file = await this.here.store.tasks.get();
    for (const project of await this.shared()) {
      const settings = file.settings[project.id];
      const org = project.orgId;
      if (settings && org) this.here.outbox.queue("settings", { key: `settings:${project.id}`, make: () => Promise.resolve({ project_id: project.id, org_id: org, data: json(settings) }) });
    }
    const mine = new Set<string>();
    for (const task of file.tasks) {
      const owner = await this.here.owner(task.id);
      if (!owner?.mine) continue;
      mine.add(task.id);
      this.sent.set(`tasks:${task.id}`, { ...owner, parent: task.projectId });
      this.here.outbox.queue("tasks", { key: `tasks:${task.id}`, make: () => Promise.resolve({ id: task.id, org_id: owner.org, project_id: task.projectId, data: json(task), deleted: false }) });
    }
    for (const [key, was] of this.sent) {
      const id = key.slice("tasks:".length);
      if (!key.startsWith("tasks:") || mine.has(id)) continue;
      this.sent.delete(key);
      this.here.outbox.queue("tasks", { key, make: () => Promise.resolve({ id, org_id: was.org, project_id: was.parent, data: json({}), deleted: true }) });
    }
  }

  /** A chat of the person's tasks: it, and its new or changing messages; deleted, gone from the cloud too. */
  private async chat(id: string, chat: Chat | null): Promise<void> {
    const { outbox, store } = this.here;
    const was = this.sent.get(`chats:${id}`);
    if (!chat) {
      if (was) outbox.queue("chats", { key: `chats:${id}`, make: () => Promise.resolve({ id, org_id: was.org, task_id: was.parent, data: json({}), deleted: true }) });
      return;
    }
    const owner = await this.here.owner(chat.taskId);
    if (!owner?.mine) return;
    this.sent.set(`chats:${id}`, { ...owner, parent: chat.taskId });
    outbox.queue("chats", { key: `chats:${id}`, make: () => Promise.resolve({ id, org_id: owner.org, task_id: chat.taskId, data: chatToCloud(chat, store.dir), deleted: false }) });
    chat.messages.forEach((message, seq) => {
      const key = `messages:${message.id}`;
      if (outbox.known.has(key) && seq < chat.messages.length - LATEST) return;
      outbox.queue("messages", { key, make: () => Promise.resolve({ id: message.id, org_id: owner.org, chat_id: id, seq, data: json(message) }) });
    });
  }

  private watch(projectId: string): void {
    if (this.folders.has(projectId)) return;
    this.folders.set(
      projectId,
      this.here.files.watch(projectId, (file) => logged(this.doc(projectId, file))),
    );
  }

  /** A Markdown file of a shared project's (one of a task's, if the task's the person's), as it is when it's sent. */
  private async doc(projectId: string, file: string): Promise<void> {
    const relative = path.relative(this.here.files.folder(projectId), file).split(path.sep).join("/");
    if (!relative.endsWith(".md") || relative.startsWith("..")) return;
    const task = /^tasks\/([^/]+)\//.exec(relative)?.[1];
    if (task && !(await this.here.owner(task))?.mine) return;
    const org = await this.here.orgOf(projectId);
    if (!org) return;
    const make = async (): Promise<Upsert<"docs">> => {
      const text = await readFile(file, "utf8").catch(() => null);
      return { project_id: projectId, path: relative, org_id: org, text: text ?? "", deleted: text === null };
    };
    this.here.outbox.queue("docs", { key: `docs:${projectId}/${relative}`, make });
  }
}
