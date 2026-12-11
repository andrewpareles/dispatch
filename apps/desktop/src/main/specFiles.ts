import { watch, type FSWatcher } from "node:fs";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Thread } from "../shared/types";

/**
 * Chat mode's spec (the other way of working from a spec, beside Spec mode's items): a chat's spec is one Markdown file,
 * `specs/<chat id>/spec.md` in the app's folder, that the user writes and edits in their own editor. It starts as their first
 * message; what they type to the agent later is added to it, under Follow-ups, as well as sent; and each time they save
 * it (in their editor, or in the note atop the chat: `write`), the agent's told what changed (`edited`).
 */

/** How long after the last change to a file it's read: an editor's save can be a few writes. */
const SETTLE_MS = 400;
const FOLLOW_UPS = "\n\n---\n\n## Follow-ups\n";

interface Watched {
  watcher: FSWatcher;
  /** What the file said when last read or written here: a change to it is the user's. */
  last: string;
  timer: NodeJS.Timeout | null;
}

/** Where a chat's spec file is, in the app's folder `dir`. */
export const specPath = (dir: string, threadId: string): string => path.join(dir, "specs", threadId, "spec.md");

export class SpecFiles {
  private readonly watched = new Map<string, Watched>();

  constructor(
    private readonly dir: string,
    /** The user saved a chat's spec: what it says now. */
    private readonly edited: (threadId: string, change: { before: string; after: string }) => void,
  ) {}

  pathOf(threadId: string): string {
    return specPath(this.dir, threadId);
  }

  async read(threadId: string): Promise<string> {
    return readFile(this.pathOf(threadId), "utf8").catch(() => "");
  }

  /** The chat's spec file, made (from its messages so far) if it has none yet, and followed from now on. */
  async ensure(thread: Thread): Promise<string> {
    const file = this.pathOf(thread.id);
    let text = await readFile(file, "utf8").catch(() => null);
    if (text === null) {
      const said = thread.messages.filter((m) => m.role === "user").map((m) => withoutNumber(m.text));
      text = `${said.join("\n\n")}\n`;
      await mkdir(path.dirname(file), { recursive: true });
      // Whole or not at all: it's there for the user's editor (and the agent) to read as soon as it's made.
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, text);
      await rename(tmp, file);
    }
    this.follow(thread.id, text);
    return file;
  }

  /** Follows the chat's spec file, if it has one. */
  followIfMade(threadId: string): void {
    void readFile(this.pathOf(threadId), "utf8").then((text) => this.follow(threadId, text), () => {});
  }

  /** What the user wrote in the spec's note atop the chat: saved, and the agent told what changed, as a save in their editor. */
  async write(threadId: string, text: string): Promise<void> {
    const file = this.pathOf(threadId);
    const before = await readFile(file, "utf8").catch(() => null);
    if (before === null) return;
    const after = `${text.trimEnd()}\n`;
    if (after === before) return;
    // Its change to the file is told now, not again when the watch sees it.
    const watched = this.watched.get(threadId);
    if (watched) watched.last = after;
    await writeFile(file, after);
    if (after.trim()) this.edited(threadId, { before, after });
  }

  /** A message the user typed to the agent, added to the spec under Follow-ups. */
  async append(threadId: string, typed: string): Promise<void> {
    const file = this.pathOf(threadId);
    const text = await readFile(file, "utf8").catch(() => null);
    if (text === null) return;
    const added = `${text.includes(FOLLOW_UPS.trim()) ? "" : FOLLOW_UPS}\n${withoutNumber(typed).trim()}\n`;
    const watched = this.watched.get(threadId);
    if (watched) watched.last = text + added;
    await appendFile(file, added);
  }

  /** Stops following a chat's spec (another mode picked, or the chat gone). */
  stop(threadId: string): void {
    const watched = this.watched.get(threadId);
    if (!watched) return;
    watched.watcher.close();
    if (watched.timer) clearTimeout(watched.timer);
    this.watched.delete(threadId);
  }

  private follow(threadId: string, text: string): void {
    // Followed already: what it last saw stays, or a save the watch is settling would look like nothing changed.
    if (this.watched.has(threadId)) return;
    const file = this.pathOf(threadId);
    try {
      const watcher = watch(file, () => this.changed(threadId));
      watcher.on("error", () => this.stop(threadId));
      this.watched.set(threadId, { watcher, last: text, timer: null });
    } catch {
      // Gone: nothing to follow.
    }
  }

  private changed(threadId: string): void {
    const watched = this.watched.get(threadId);
    if (!watched) return;
    if (watched.timer) clearTimeout(watched.timer);
    watched.timer = setTimeout(() => {
      watched.timer = null;
      void this.read(threadId).then((text) => {
        // An editor that saves by replacing the file ends the watch: followed again.
        if (!this.watched.has(threadId)) return;
        this.stop(threadId);
        this.follow(threadId, watched.last);
        if (!text.trim() || text === watched.last) return;
        const before = watched.last;
        const now = this.watched.get(threadId);
        if (now) now.last = text;
        this.edited(threadId, { before, after: text });
      });
    }, SETTLE_MS);
  }
}

/** "[text 3] Fix it" → "Fix it": a message as the user typed it. */
function withoutNumber(text: string): string {
  return text.replace(/^\[text \d+\]\s*/, "");
}

/** What changed from `before` to `after`, a line each: "- " for a line taken out, "+ " for one put in (blank lines left out). */
export function changedLines(before: string, after: string): string {
  const a = before.split("\n");
  const b = after.split("\n");
  // The longest run of lines the two have in common, in order (they're short: a spec).
  const common: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const lines: string[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) [i, j] = [i + 1, j + 1];
    else if (j < b.length && (i === a.length || common[i][j + 1] >= common[i + 1][j])) lines.push(`+ ${b[j++]}`);
    else lines.push(`- ${a[i++]}`);
  }
  return lines.filter((line) => line.trim().length > 1).join("\n");
}
