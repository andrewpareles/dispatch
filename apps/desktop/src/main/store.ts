import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { AppSettings } from "../shared/ipc";
import type { Chat, Project, Settings, Task } from "../shared/model";
import { AppSettingsSchema, ChatSchema, ProjectSchema, SettingsSchema, TaskSchema } from "./schemas";

/** A JSON file as `schema` has it; null if there's none. Rejects if it isn't as `schema` says. */
export async function readJson<T>(file: string, schema: z.ZodType<T>): Promise<T | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
  const parsed = schema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`${path.basename(file)} isn't as Dispatch keeps it: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** Written whole or not at all: to a file beside it, then moved over it. */
export async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(data, null, 2));
  await rename(temp, file);
}

/** A JSON file, read once and kept here, written after each change, one change at a time. */
export class JsonFile<T> {
  private value: Promise<T> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly watchers = new Set<(value: T) => void>();

  constructor(
    private readonly file: string,
    private readonly kept: { schema: z.ZodType<T>; empty(): T },
  ) {}

  get(): Promise<T> {
    this.value ??= readJson(this.file, this.kept.schema).then((saved) => saved ?? this.kept.empty());
    return this.value;
  }

  /** Runs `change` on the value as the last change left it, then writes it. */
  update<R>(change: (value: T) => R): Promise<R> {
    return this.queued(async () => {
      const value = await this.get();
      const result = change(value);
      await writeJson(this.file, value);
      this.told(value);
      return result;
    });
  }

  /** Puts `value` in place of what's there. */
  set(value: T): Promise<void> {
    return this.queued(async () => {
      this.value = Promise.resolve(value);
      await writeJson(this.file, value);
      this.told(value);
    });
  }

  /** Calls `changed` with the value as each write here leaves it, which it doesn't change; returns what stops it. */
  watch(changed: (value: T) => void): () => void {
    this.watchers.add(changed);
    return () => this.watchers.delete(changed);
  }

  private told(value: T): void {
    for (const changed of this.watchers) changed(value);
  }

  private queued<R>(work: () => Promise<R>): Promise<R> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => undefined);
    return next;
  }
}

export interface TasksFile {
  tasks: Task[];
  settings: Record<string, Settings>;
}

const TasksFileSchema: z.ZodType<TasksFile> = z.object({ tasks: z.array(TaskSchema), settings: z.record(z.string(), SettingsSchema) });

/** Everything Dispatch keeps, as JSON files in its folder: projects, tasks and their settings, chats, the app's settings. */
export class Store {
  readonly projects: JsonFile<Project[]>;
  readonly tasks: JsonFile<TasksFile>;
  readonly app: JsonFile<AppSettings>;
  private readonly chats = new Map<string, JsonFile<Chat | null>>();
  private readonly chatWatchers = new Set<(id: string, chat: Chat | null) => void>();

  constructor(readonly dir: string) {
    this.projects = new JsonFile(path.join(dir, "projects.json"), { schema: z.array(ProjectSchema), empty: () => [] });
    this.tasks = new JsonFile(path.join(dir, "tasks.json"), { schema: TasksFileSchema, empty: () => ({ tasks: [], settings: {} }) });
    this.app = new JsonFile(path.join(dir, "app.json"), { schema: AppSettingsSchema, empty: () => ({ model: null, autoApprove: false, theme: "system", editor: null, account: null }) });
  }

  chat(id: string): JsonFile<Chat | null> {
    const kept = this.chats.get(id);
    if (kept) return kept;
    const file = new JsonFile(path.join(this.dir, "chats", `${id}.json`), { schema: ChatSchema.nullable(), empty: () => null });
    file.watch((chat) => this.toldOfChat(id, chat));
    this.chats.set(id, file);
    return file;
  }

  async deleteChat(id: string): Promise<void> {
    this.chats.delete(id);
    await rm(path.join(this.dir, "chats", `${id}.json`), { force: true });
    this.toldOfChat(id, null);
  }

  /** Calls `changed` with each chat as a write leaves it, or null once it's deleted; returns what stops it. */
  watchChats(changed: (id: string, chat: Chat | null) => void): () => void {
    this.chatWatchers.add(changed);
    return () => this.chatWatchers.delete(changed);
  }

  private toldOfChat(id: string, chat: Chat | null): void {
    for (const changed of this.chatWatchers) changed(id, chat);
  }
}
