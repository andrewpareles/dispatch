import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Thread } from "../shared/types";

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
          readJson<Thread>(this.file("threads", name)).catch((err) => {
            console.error(`skipping unreadable thread ${name}:`, err);
            return null;
          }),
        ),
    );
    return threads.filter((thread): thread is Thread => thread !== null);
  }

  async thread(id: string): Promise<Thread | null> {
    if (!/^[0-9a-f-]{36}$/.test(id)) return null;
    return readJson<Thread>(this.file("threads", `${id}.json`));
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
