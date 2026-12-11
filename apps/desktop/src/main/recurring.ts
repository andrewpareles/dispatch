import { randomUUID } from "node:crypto";
import type { Every, Recurring } from "../shared/types";
import { readJson, writeJson } from "./store";

const PERIOD: Record<Every, number> = { hour: 3_600_000, day: 86_400_000, week: 604_800_000 };
/** A recurring task as a window sent it: its words, and its title (else their first line). */
export function recurringFrom(input: Omit<Recurring, "id" | "nextAt">): Omit<Recurring, "id" | "nextAt"> {
  const words = input.text.trim();
  if (!words) throw new Error("A recurring task needs a project, words and how often.");
  return { ...input, title: input.title.trim() || words.split("\n")[0].slice(0, 80), text: words };
}

/**
 * The projects' recurring tasks (recurring.json). Each is made, as a new task started at once, when it's added and then
 * every hour, day or week while the app's open; one due while it was closed is made once, within a minute of it opening.
 */
export class RecurringTasks {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly make: (recurring: Recurring) => Promise<void>,
  ) {}

  async list(): Promise<Recurring[]> {
    return (await readJson<Recurring[]>(this.file)) ?? [];
  }

  add(recurring: Omit<Recurring, "id" | "nextAt">): Promise<void> {
    return this.change((all) => [...all, { ...recurring, id: randomUUID(), nextAt: 0 }]);
  }

  remove(id: string): Promise<void> {
    return this.change((all) => all.filter((r) => r.id !== id));
  }

  /** Each minute from now on: what's due, made. */
  start(): void {
    setInterval(() => void this.change((all) => all), 60_000);
  }

  /** One change at a time; then what's due is made, and next due a period from now. */
  private change(edit: (all: Recurring[]) => Recurring[]): Promise<void> {
    const done = this.queue.then(async () => {
      const now = Date.now();
      const all = edit(await this.list());
      const due = all.filter((r) => r.nextAt <= now);
      await writeJson(this.file, all.map((r) => (r.nextAt <= now ? { ...r, nextAt: now + PERIOD[r.every] } : r)));
      for (const r of due) await this.make(r).catch((err: unknown) => console.error(`“${r.title}” wasn’t made:`, err));
    });
    this.queue = done.catch(() => {});
    return done;
  }
}
