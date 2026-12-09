import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Project } from "../../shared/model";
import { emit } from "../ipc";
import type { Store } from "../store";
import { chatFromCloud, messageFromCloud, settingsFromCloud, taskFromCloud, type Row } from "./rows";

/** Where the mirror writes, and what it asks: whether a task's this Mac's to say (its person's), and where a repo is here. */
interface Here {
  store: Store;
  folder: (projectId: string) => string;
  mine: (taskId: string) => Promise<boolean>;
  located: (remote: string | null) => Promise<string>;
}

/** Puts `item` in place of the one with its id in `list`, or at its end. */
function put<T extends { id: string }>(list: T[], item: T): void {
  const at = list.findIndex((it) => it.id === item.id);
  if (at >= 0) list.splice(at, 1, item);
  else list.push(item);
}

/**
 * What changes in the cloud, written here as this Mac keeps it: an org's projects, boards, Markdown files and chats.
 * What's this Mac's to say (its person's tasks, their chats and files) isn't written over: the cloud has it from here.
 */
export class Mirror {
  constructor(private readonly here: Here) {}

  /** A project: its name, and where its repo is on this Mac, found by its origin (else nowhere yet). */
  async project(row: Row<"projects">): Promise<void> {
    const located = row.deleted ? "" : await this.here.located(row.remote);
    await this.here.store.projects.update((list) => {
      const kept = list.find((p) => p.id === row.id);
      if (row.deleted) return void list.splice(0, list.length, ...list.filter((p) => p.id !== row.id));
      const project: Project = { id: row.id, name: row.name, orgId: row.org_id, path: [kept?.path, located].find(Boolean) ?? "" };
      put(list, project);
    });
    // The projects shown.
    emit("account");
  }

  async settings(row: Row<"settings">): Promise<void> {
    const settings = settingsFromCloud(row.data);
    await this.here.store.tasks.update((f) => void (f.settings[row.project_id] = settings));
    emit("board", row.project_id);
  }

  async task(row: Row<"tasks">): Promise<void> {
    if (await this.here.mine(row.id)) return;
    const task = row.deleted ? null : taskFromCloud(row.data);
    await this.here.store.tasks.update((f) => {
      if (task) put(f.tasks, task);
      else f.tasks = f.tasks.filter((t) => t.id !== row.id);
    });
    emit("board", row.project_id);
  }

  /** A chat, with the messages it has here, which come as rows of their own. */
  async chat(row: Row<"chats">): Promise<void> {
    if (await this.here.mine(row.task_id)) return;
    if (row.deleted) return this.here.store.deleteChat(row.id);
    const file = this.here.store.chat(row.id);
    const messages = (await file.get())?.messages ?? [];
    await file.set(chatFromCloud(row.data, { dir: this.here.store.dir, messages }));
    emit("chat", row.id);
  }

  /** A message, in its place in its chat, which comes first: before it, the message isn't kept (false), to be taken again. */
  async message(row: Row<"messages">): Promise<boolean> {
    const file = this.here.store.chat(row.chat_id);
    const chat = await file.get();
    if (!chat) return false;
    if (await this.here.mine(chat.taskId)) return true;
    const message = messageFromCloud(row.data);
    await file.update((c) => {
      if (!c) return;
      const at = c.messages.findIndex((m) => m.id === message.id);
      if (at >= 0) c.messages.splice(at, 1, message);
      else c.messages.splice(Math.min(row.seq, c.messages.length), 0, message);
    });
    emit("chat", row.chat_id);
    return true;
  }

  /** A Markdown file of a project's, in its folder here: only ever there, and only Markdown. */
  async doc(row: Row<"docs">): Promise<void> {
    const task = /^tasks\/([^/]+)\//.exec(row.path)?.[1];
    if (task && (await this.here.mine(task))) return;
    const folder = this.here.folder(row.project_id);
    const file = path.resolve(folder, row.path);
    if (!file.startsWith(`${folder}${path.sep}`) || !file.endsWith(".md")) return;
    if (row.deleted) await rm(file, { force: true });
    else {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, row.text);
    }
    emit("board", row.project_id);
  }
}
