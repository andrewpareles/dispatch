import type { Task } from "../../shared/model";
import type { Chats } from "../chats";
import type { Files } from "../files";
import { emit } from "../ipc";
import type { Tasks } from "./tasks";

/** How long after the user's last save of a spec its manager's told, so it gets the spec once they've stopped typing. */
const SETTLE_MS = 1500;
/** How long the board waits after a file changes to look again, so a burst of changes is one look. */
const BOARD_MS = 200;
/** Where a spec's follow-ups start: what's added to it after it was first written. */
const FOLLOWUPS = "--\n\nfollowups:";

/** A spec with `text` added as a follow-up: under its followups line, which the first one makes. */
export function withFollowup(spec: string, text: string): string {
  if (!spec) return text;
  return /^follow-?ups:\s*$/im.test(spec) ? `${spec}\n\n${text}` : `${spec}\n\n${FOLLOWUPS}\n\n${text}`;
}

/**
 * Tasks' specs, a Markdown file each, which the user may edit in their own editor: what's written to
 * a task's manager is added to its spec, and an edit of the spec as a whole goes to its manager.
 */
export class Specs {
  /** Each spec as the app last wrote it or told its manager. */
  private readonly known = new Map<string, string>();
  private readonly watching = new Map<string, () => void>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly board: { tasks: Tasks; files: Files; chats: Chats; runsHere: (task: Task) => Promise<boolean> }) {}

  async read(task: { id: string; projectId: string }): Promise<string> {
    const text = (await this.board.files.spec(task)).trim();
    if (!this.known.has(task.id)) this.known.set(task.id, text);
    return text;
  }

  async write(task: { id: string; projectId: string }, text: string): Promise<void> {
    this.known.set(task.id, text.trim());
    await this.board.files.writeSpec(task, text.trim());
  }

  /** The user said more of what they want: its spec has it, its manager gets it, and its review runs again, though it had stopped. */
  async add(id: string, text: string): Promise<void> {
    const before = await this.board.tasks.find(id);
    const spec = await this.read(before);
    await this.write(before, withFollowup(spec, text));
    const task = await this.board.tasks.update(id, (t) => {
      t.round = 0;
      if (t.review.state !== "running") t.review = { state: "idle" };
    });
    const { manager } = task;
    if (manager) await this.board.chats.send(manager, { role: "user", text });
  }

  /** The user's edit, written in the app: saved as theirs, and its manager told now, as of an edit in the editor. */
  async edit(id: string, text: string): Promise<void> {
    await this.board.files.writeSpec(await this.board.tasks.find(id), text.trim());
    await this.edited(id);
  }

  /** Watches a project's folder: the board's shown again as its files change, and an edited spec goes to its task's manager. */
  watch(projectId: string): void {
    if (this.watching.has(projectId)) return;
    this.watching.set(
      projectId,
      this.board.files.watch(projectId, (file) => {
        this.later(`board:${projectId}`, { ms: BOARD_MS, run: () => emit("board", projectId) });
        const task = /[/\\]tasks[/\\]([^/\\]+)[/\\]spec\.md$/.exec(file)?.[1];
        if (task) this.later(task, { ms: SETTLE_MS, run: () => void this.edited(task) });
      }),
    );
  }

  private later(key: string, call: { ms: number; run: () => void }): void {
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        call.run();
      }, call.ms),
    );
  }

  /** A spec the user edited: its manager's told, with the spec as it is now. */
  private async edited(id: string): Promise<void> {
    const task = (await this.board.tasks.all()).find((t) => t.id === id);
    // Another person's (its spec came from the cloud): their Mac tells its manager.
    if (!task || !(await this.board.runsHere(task))) return;
    const text = (await this.board.files.spec(task)).trim();
    if (text === this.known.get(id)) return;
    this.known.set(id, text);
    const { manager } = task;
    // The app's word, not the user's: the chat shows it as a line (You edited spec.md), not the whole spec as theirs.
    if (manager && text) await this.board.chats.send(manager, { role: "app", about: "spec", text: `The user changed the task's spec. It reads now:\n\n${text}` });
  }
}
