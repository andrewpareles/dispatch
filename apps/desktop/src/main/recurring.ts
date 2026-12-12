import { randomUUID } from "node:crypto";
import type { Every, Recurring } from "../shared/types";
import { readJson, writeJson } from "./store";

type NewRecurring = Omit<Recurring, "id" | "nextAt">;

const PERIOD: Record<Every, number> = { hour: 3_600_000, day: 86_400_000, week: 604_800_000 };

/** A recurring task as a window sent it: its words, and its title (else their first line). */
export function recurringFrom(input: NewRecurring): NewRecurring {
  const words = input.text.trim();
  if (!words) throw new Error("A recurring task needs a project, words and how often.");
  return { ...input, title: input.title.trim() || words.replace(/\n[\s\S]*/, "").slice(0, 80), text: words };
}

/**
 * The projects' recurring tasks (recurring.json): each a task as any other, that's made, started at once, when it's added,
 * then asked its words again every hour, day or week while the app's open (one due while it was closed, once, within a
 * minute of it opening); its task gone, it's made again.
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

  /** Added, its task made at once: its id. */
  async add(recurring: NewRecurring): Promise<string> {
    const id = randomUUID();
    await this.change((all) => [...all, { ...recurring, id, nextAt: 0 }]);
    return id;
  }

  remove(id: string): Promise<void> {
    return this.change((all) => all.filter((r) => r.id !== id));
  }

  start(): void {
    setInterval(() => void this.change((all) => all), 60_000);
  }

  /** One change at a time (not the store's lock: making a task takes it); then what's due is made, next due a period on. */
  private change(edit: (all: Recurring[]) => Recurring[]): Promise<void> {
    const done = this.queue.then(async () => {
      const now = Date.now();
      const all = edit(await this.list());
      await writeJson(this.file, all.map((r) => (r.nextAt <= now ? { ...r, nextAt: now + PERIOD[r.every] } : r)));
      for (const r of all.filter((r) => r.nextAt <= now)) await this.make(r).catch((err: unknown) => console.error(`“${r.title}” wasn’t made:`, err));
    });
    this.queue = done.catch(() => {});
    return done;
  }
}
