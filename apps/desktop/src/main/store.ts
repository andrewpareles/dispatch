import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { FileUIPart } from "ai";
import { callText, itemIds } from "../shared/spec";
import type { FolderSetting, Thread, WorktreesFolder } from "../shared/types";

const defaultWorktreesFolder = () => path.join(homedir(), ".void", "worktrees");

/**
 * Where new projects' folders go unless another's chosen: the Desktop. With data of its own (DISPATCH_DATA_DIR, as the tests
 * have), a folder in that, so such a run never makes projects on the real Desktop.
 */
const defaultProjectsFolder = (dataDir: string) => (process.env.DISPATCH_DATA_DIR ? path.join(dataDir, "projects") : path.join(homedir(), "Desktop"));

export interface StoredProject {
  id: string;
  name: string;
  /** Its folder, a repository's own checkout; none for a project without one. */
  path?: string;
  /** Set while removed from the app. Its chats are kept, and come back if it's added again. */
  removedAt?: number;
}

/** The order the sidebar's lists were dragged into, and which other agents' chats are tabs. */
export interface Layout {
  projects: string[];
  /** Project id -> worktree paths. */
  worktrees: Record<string, string[]>;
  /** See `AppState.agentTabs`. */
  agentTabs: Record<string, boolean>;
  /** Worktrees archived out of the sidebar, by the path they go back to: their folders in .archived beside it (archiveFolder), or still there if archived before archiving moved them. */
  archivedWorktrees: string[];
  /** Branches tasks started: each one's worktree path -> its task's. */
  branches: Record<string, string>;
}

/** An item of a chat's spec as an earlier version kept it: apart from the chat, which it joined once started. */
interface EarlierItem {
  id: string;
  text: string;
  files?: FileUIPart[];
  createdAt: number;
  started?: boolean;
}

/** A saved thread as this version knows it: an earlier version's spec items that hadn't started join the chat, numbered, in order. */
function asKnown(thread: Thread | null): Thread | null {
  const earlier = (thread as { spec?: EarlierItem[] } | null)?.spec;
  if (!thread || !earlier) return thread;
  delete (thread as { spec?: unknown }).spec;
  let last = Math.max(0, ...itemIds(thread.messages));
  for (const item of earlier) {
    if (item.started) continue;
    const text = callText({ name: "text", id: ++last, text: item.text });
    const files = item.files ?? [];
    thread.messages.push({ id: item.id, role: "user", text, parts: files.length > 0 ? [...files, { type: "text", text }] : undefined, createdAt: item.createdAt });
  }
  return thread;
}

/** A thread as its file had it when it was last read or saved, with the file's size and time then. */
interface Kept {
  thread: Thread;
  size: number;
  mtimeMs: number;
}

/** Plain JSON on disk: `projects.json`, plus one file per thread in `threads/`. */
export class Store {
  /**
   * Threads as last read or saved, by file name: a file is read again only once its size or time
   * says it changed (so a change made outside the app is still read). Not to be changed in place,
   * but by saving: `thread` reads a copy to change.
   */
  private kept = new Map<string, Kept>();
  /** Each thread's version, a new one each time it's read anew or saved: what the window has needn't be sent again. */
  private versions = new WeakMap<Thread, number>();
  private version = 0;
  /** Each thread file's writes, one after another, so what's kept is what's on disk. */
  private writes = new Map<string, Promise<unknown>>();

  constructor(readonly dir: string) {}

  async projects(): Promise<StoredProject[]> {
    return (await readJson<StoredProject[]>(this.file("projects.json"))) ?? [];
  }

  async saveProjects(projects: StoredProject[]): Promise<void> {
    await writeJson(this.file("projects.json"), projects);
  }

  /** Every thread, as kept: not to be changed in place. */
  async threads(): Promise<Thread[]> {
    let names: string[];
    try {
      names = (await readdir(this.file("threads"))).filter((name) => name.endsWith(".json"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      names = [];
    }
    const listed = new Set(names);
    for (const name of this.kept.keys()) if (!listed.has(name)) this.kept.delete(name);
    const threads = await Promise.all(
      names.map((name) =>
        this.read(name).catch((err) => {
          console.error(`skipping unreadable thread ${name}:`, err);
          return null;
        }),
      ),
    );
    return threads.filter((thread): thread is Thread => thread !== null);
  }

  /** A thread, a copy of its own to change and save. */
  async thread(id: string): Promise<Thread | null> {
    if (!/^[0-9a-f-]{36}$/.test(id)) return null;
    const thread = await this.read(`${id}.json`);
    return thread && structuredClone(thread);
  }

  /** The thread's version, as `threads` gave it. */
  versionOf(thread: Thread): number {
    return this.versions.get(thread) ?? 0;
  }

  /** Saves the thread, which is then kept as it is: not to be changed after. */
  async saveThread(thread: Thread): Promise<void> {
    const name = `${thread.id}.json`;
    await this.writing(name, async () => {
      const file = this.file("threads", name);
      await writeJson(file, thread);
      const { size, mtimeMs } = await stat(file);
      this.kept.set(name, { thread, size, mtimeMs });
      this.versions.set(thread, ++this.version);
    });
  }

  async deleteThread(id: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/.test(id)) return;
    const name = `${id}.json`;
    await this.writing(name, async () => {
      await rm(this.file("threads", name), { force: true });
      this.kept.delete(name);
    });
  }

  /** The thread file as kept, unless it's changed since (or isn't kept yet): then as it's read now. */
  private async read(name: string): Promise<Thread | null> {
    const file = this.file("threads", name);
    const info = await stat(file).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return null;
      throw err;
    });
    if (!info) {
      this.kept.delete(name);
      return null;
    }
    const kept = this.kept.get(name);
    if (kept && kept.size === info.size && kept.mtimeMs === info.mtimeMs) return kept.thread;
    const thread = asKnown(await readJson<Thread>(file));
    // Shared with a team before teams were called teams (orgId): that team. A reviewer from before chats had roles: one.
    const before = thread as (Thread & { orgId?: string; reviewer?: boolean }) | null;
    if (before?.orgId) {
      before.teamId ??= before.orgId;
      delete before.orgId;
    }
    if (before?.reviewer) {
      before.role = "reviewer";
      delete before.reviewer;
    }
    if (thread) {
      this.kept.set(name, { thread, size: info.size, mtimeMs: info.mtimeMs });
      this.versions.set(thread, ++this.version);
    }
    return thread;
  }

  /** Runs `write` once the file's earlier writes are done. */
  private writing(name: string, write: () => Promise<void>): Promise<void> {
    const run = (this.writes.get(name) ?? Promise.resolve()).then(write, write);
    const settled = run.catch(() => {});
    this.writes.set(name, settled);
    void settled.then(() => {
      if (this.writes.get(name) === settled) this.writes.delete(name);
    });
    return run;
  }

  async layout(): Promise<Layout> {
    const saved = await readJson<Partial<Layout>>(this.file("sidebar.json"));
    // Only what's known, so anything older versions saved (like purple dots) is dropped.
    return {
      projects: saved?.projects ?? [],
      worktrees: saved?.worktrees ?? {},
      agentTabs: saved?.agentTabs ?? {},
      archivedWorktrees: saved?.archivedWorktrees ?? [],
      branches: saved?.branches ?? {},
    };
  }

  async saveLayout(layout: Layout): Promise<void> {
    await writeJson(this.file("sidebar.json"), layout);
  }

  /** Where new worktrees go: the folder chosen in Settings, else ~/.void/worktrees (in the home the app sees). */
  async worktreesFolder(): Promise<WorktreesFolder> {
    const saved = await readJson<{ path?: unknown }>(this.file("worktrees.json")).catch(() => null);
    const chosen = typeof saved?.path === "string" && path.isAbsolute(saved.path) ? saved.path : null;
    return { path: chosen ?? defaultWorktreesFolder(), custom: chosen !== null };
  }

  /** The folders Dispatch makes worktrees in: the one chosen in Settings, and the default one (as it may have been before). */
  async ownWorktreeFolders(): Promise<string[]> {
    return [...new Set([(await this.worktreesFolder()).path, defaultWorktreesFolder()])];
  }

  /** Keeps the folder chosen; null, or the default folder itself, goes back to the default. */
  async saveWorktreesFolder(folder: string | null): Promise<WorktreesFolder> {
    const custom = folder !== null && path.resolve(folder) !== defaultWorktreesFolder();
    await writeJson(this.file("worktrees.json"), custom ? { path: folder } : {});
    return this.worktreesFolder();
  }

  async projectsFolder(): Promise<FolderSetting> {
    const saved = await readJson<{ path?: unknown }>(this.file("projects-folder.json")).catch(() => null);
    const chosen = typeof saved?.path === "string" && path.isAbsolute(saved.path) ? saved.path : null;
    return { path: chosen ?? defaultProjectsFolder(this.dir), custom: chosen !== null };
  }

  /** Keeps the folder chosen; null, or the default folder itself, goes back to the default. */
  async saveProjectsFolder(folder: string | null): Promise<FolderSetting> {
    const custom = folder !== null && path.resolve(folder) !== defaultProjectsFolder(this.dir);
    await writeJson(this.file("projects-folder.json"), custom ? { path: folder } : {});
    return this.projectsFolder();
  }

  private file(...parts: string[]): string {
    return path.join(this.dir, ...parts);
  }
}

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Write to a temp file and rename it into place, so a crash never leaves half a file. */
export async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}
