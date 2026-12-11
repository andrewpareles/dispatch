import { watch, type FSWatcher } from "node:fs";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Thread } from "../shared/types";

/**
 * Chat mode's spec: specs/<chat id>/spec.md in the app's folder, which the user edits in their own editor. It starts as their
 * first message; what they type to the agent later is added under Follow-ups; each time they save it (or the note atop the
 * chat: `write`), the agent's told what changed (`edited`).
 */

/** How long after a file's last change it's read: an editor's save can be a few writes. */
const SETTLE_MS = 400;
const FOLLOW_UPS = "\n\n---\n\n## Follow-ups\n";

export const specPath = (dir: string, threadId: string): string => path.join(dir, "specs", threadId, "spec.md");
const withoutNumber = (text: string) => text.replace(/^\[text \d+\]\s*/, "");

export class SpecFiles {
  /** Each file followed, with what it said when last read or written here: a change from that is the user's. */
  private readonly watched = new Map<string, { watcher: FSWatcher; last: string; timer: NodeJS.Timeout | undefined }>();

  constructor(
    private readonly dir: string,
    private readonly edited: (threadId: string, change: { before: string; after: string }) => void,
  ) {}

  read(threadId: string): Promise<string> {
    return readFile(specPath(this.dir, threadId), "utf8").catch(() => "");
  }

  /** The chat's spec file, made from its messages if it has none yet, and followed from now on. */
  async ensure(thread: Thread): Promise<string> {
    const file = specPath(this.dir, thread.id);
    let text = await readFile(file, "utf8").catch(() => null);
    if (text === null) {
      text = `${thread.messages.flatMap((m) => (m.role === "user" ? [withoutNumber(m.text)] : [])).join("\n\n")}\n`;
      await mkdir(path.dirname(file), { recursive: true });
      // Whole or not at all: read mid-write, it would be empty.
      const temp = `${file}.${process.pid}.tmp`;
      await writeFile(temp, text);
      await rename(temp, file);
    }
    this.follow(thread.id, text);
    return file;
  }

  followIfMade(threadId: string): void {
    void readFile(specPath(this.dir, threadId), "utf8").then((text) => this.follow(threadId, text), () => {});
  }

  /** The note atop the chat, saved: the agent's told what changed, as for a save in the user's editor. */
  async write(threadId: string, text: string): Promise<void> {
    const file = specPath(this.dir, threadId);
    const before = await readFile(file, "utf8").catch(() => null);
    const after = `${text.trimEnd()}\n`;
    if (before === null || after === before) return;
    // Told now, not again when the watch sees it.
    this.remember(threadId, after);
    await writeFile(file, after);
    if (after.trim()) this.edited(threadId, { before, after });
  }

  async append(threadId: string, typed: string): Promise<void> {
    const file = specPath(this.dir, threadId);
    const text = await readFile(file, "utf8").catch(() => null);
    if (text === null) return;
    const added = `${text.includes(FOLLOW_UPS.trim()) ? "" : FOLLOW_UPS}\n${withoutNumber(typed).trim()}\n`;
    this.remember(threadId, text + added);
    await appendFile(file, added);
  }

  stop(threadId: string): void {
    const watched = this.watched.get(threadId);
    if (!watched) return;
    watched.watcher.close();
    clearTimeout(watched.timer);
    this.watched.delete(threadId);
  }

  private remember(threadId: string, text: string): void {
    const watched = this.watched.get(threadId);
    if (watched) watched.last = text;
  }

  /** Followed already, what it last said stays: the spec note's re-read mustn't hide a save that's settling. */
  private follow(threadId: string, text: string): void {
    if (this.watched.has(threadId)) return;
    try {
      const watcher = watch(specPath(this.dir, threadId), () => this.changed(threadId));
      watcher.on("error", () => this.stop(threadId));
      this.watched.set(threadId, { watcher, last: text, timer: undefined });
    } catch {
      // Gone: nothing to follow.
    }
  }

  private changed(threadId: string): void {
    const watched = this.watched.get(threadId);
    if (!watched) return;
    clearTimeout(watched.timer);
    watched.timer = setTimeout(() => {
      watched.timer = undefined;
      void this.read(threadId).then((text) => {
        if (!this.watched.has(threadId)) return;
        const before = watched.last;
        // An editor that saves by replacing the file ends the watch: it's followed again.
        this.stop(threadId);
        this.follow(threadId, text.trim() ? text : before);
        if (text.trim() && text !== before) this.edited(threadId, { before, after: text });
      });
    }, SETTLE_MS);
  }
}

/** What changed, a line each: "- " taken out, "+ " put in (blank lines left out), by the longest run of lines the two share. */
export function changedLines(before: string, after: string): string {
  const a = before.split("\n");
  const b = after.split("\n");
  // common[i * width + j]: the longest run a[i..] and b[j..] share, in order (they're short: a spec).
  const width = b.length + 1;
  const common = Array.from({ length: (a.length + 1) * width }, () => 0);
  const at = (i: number, j: number) => common[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const lines: string[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) [i, j] = [i + 1, j + 1];
    else if (j < b.length && (i === a.length || at(i, j + 1) >= at(i + 1, j))) lines.push(`+ ${b[j++]}`);
    else lines.push(`- ${a[i++]}`);
  }
  return lines.filter((line) => line.trim().length > 1).join("\n");
}
