import { DEFAULT_SETTINGS, type Project, type Result, type Settings, type Task } from "../../shared/model";
import { detectTests } from "../detect-tests";
import { emit } from "../ipc";
import type { Store } from "../store";

/** The board's tasks and each project's settings, as saved: each change written, and the window told. */
export class Tasks {
  constructor(private readonly store: Store) {}

  async all(): Promise<Task[]> {
    return (await this.store.tasks.get()).tasks;
  }

  async find(id: string): Promise<Task> {
    const task = (await this.all()).find((t) => t.id === id);
    if (!task) throw new Error("That task isn't on the board any more.");
    return structuredClone(task);
  }

  async project(id: string): Promise<Project> {
    const found = (await this.store.projects.get()).find((p) => p.id === id);
    if (!found) throw new Error("Project not found.");
    return found;
  }

  async add(task: Task): Promise<void> {
    await this.store.tasks.update((f) => void f.tasks.push(task));
    emit("board", task.projectId);
  }

  async remove(task: Task): Promise<void> {
    await this.store.tasks.update((f) => void (f.tasks = f.tasks.filter((t) => t.id !== task.id)));
    emit("board", task.projectId);
  }

  async update(id: string, change: (task: Task) => void): Promise<Task> {
    const task = await this.store.tasks.update((f) => {
      const found = f.tasks.find((t) => t.id === id);
      if (!found) return null;
      change(found);
      found.updatedAt = Date.now();
      return structuredClone(found);
    });
    if (!task) throw new Error("That task isn't on the board any more.");
    emit("board", task.projectId);
    return task;
  }

  /** How a test or a reviewer went. */
  record(id: string, part: { id: string; result: Result }): Promise<Task> {
    return this.update(id, (t) => void (t.results[part.id] = part.result));
  }

  /** A project's settings; the first time, with the tests its repo has. */
  async settings(projectId: string): Promise<Settings> {
    const saved = (await this.store.tasks.get()).settings[projectId];
    if (saved?.detected) return structuredClone(saved);
    const { path } = await this.project(projectId);
    // A shared project not on this Mac: its tests are found where it is.
    if (!path) return structuredClone(saved ?? DEFAULT_SETTINGS);
    const tests = await detectTests(path);
    return this.store.tasks.update((f) => {
      const settings = f.settings[projectId] ?? structuredClone(DEFAULT_SETTINGS);
      if (!settings.detected) Object.assign(settings, { tests: [...tests, ...settings.tests], detected: true });
      f.settings[projectId] = settings;
      return structuredClone(settings);
    });
  }

  async saveSettings(projectId: string, patch: Partial<Settings>): Promise<void> {
    await this.settings(projectId);
    await this.store.tasks.update((f) => void Object.assign(f.settings[projectId] ?? {}, patch));
    emit("board", projectId);
  }
}
