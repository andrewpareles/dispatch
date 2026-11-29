import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { FileUIPart } from "ai";
import { parseSpec } from "../shared/spec";
import type { Thread, WorktreesFolder } from "../shared/types";

const defaultWorktreesFolder = () => path.join(homedir(), ".void", "worktrees");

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
  /** Worktrees archived out of the sidebar, by path; they're still on disk. */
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
  let last = Math.max(0, ...thread.messages.flatMap((m) => (m.role === "user" && parseSpec(m.text)?.kind === "item" ? [(parseSpec(m.text) as { id: number }).id] : [])));
  for (const item of earlier) {
    if (item.started) continue;
    const text = `[${++last}]${item.text ? ` ${item.text}` : ""}`;
    const files = item.files ?? [];
    thread.messages.push({ id: item.id, role: "user", text, parts: files.length > 0 ? [...files, { type: "text", text }] : undefined, createdAt: item.createdAt });
  }
  return thread;
}

/** Plain JSON on disk: `projects.json`, plus one file per thread in `threads/`. */
export class Store {
  constructor(readonly dir: string) {}

  async projects(): Promise<StoredProject[]> {
    return (await readJson<StoredProject[]>(this.file("projects.json"))) ?? [];
  }

  async saveProjects(projects: StoredProject[]): Promise<void> {
    await writeJson(this.file("projects.json"), projects);
  }

  async threads(): Promise<Thread[]> {
    let names: string[];
    try {
      names = await readdir(this.file("threads"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    const threads = await Promise.all(
      names
        .filter((name) => name.endsWith(".json"))
        .map((name) =>
          readJson<Thread>(this.file("threads", name))
            .then(asKnown)
            .catch((err) => {
              console.error(`skipping unreadable thread ${name}:`, err);
              return null;
            }),
        ),
    );
    return threads.filter((thread): thread is Thread => thread !== null);
  }

  async thread(id: string): Promise<Thread | null> {
    if (!/^[0-9a-f-]{36}$/.test(id)) return null;
    return asKnown(await readJson<Thread>(this.file("threads", `${id}.json`)));
  }

  async saveThread(thread: Thread): Promise<void> {
    await writeJson(this.file("threads", `${thread.id}.json`), thread);
  }

  async deleteThread(id: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/.test(id)) return;
    await rm(this.file("threads", `${id}.json`), { force: true });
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

  /** Keeps the folder chosen; null, or the default folder itself, goes back to the default. */
  async saveWorktreesFolder(folder: string | null): Promise<WorktreesFolder> {
    const custom = folder !== null && path.resolve(folder) !== defaultWorktreesFolder();
    await writeJson(this.file("worktrees.json"), custom ? { path: folder } : {});
    return this.worktreesFolder();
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
