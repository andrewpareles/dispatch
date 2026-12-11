import type { DynamicToolUIPart } from "ai";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { AgentThread, Message } from "../../shared/types";

/** Where a coding agent keeps its chats: it finds them in worktrees, and reads one. */
export interface AgentSource {
  /** Its chats in these worktrees or their subfolders, each under the deepest worktree it's in. */
  find: (worktrees: string[]) => Promise<AgentThread[]>;
  /** A chat's messages, with its tool calls as the chat view shows them. */
  read: (id: string) => Promise<Message[]>;
}

export const gone = () => new Error("This chat isn’t there anymore.");

/** Builds the chat view's messages from an agent's record: the user's, and replies of text and tool calls. */
export class Transcript {
  readonly messages: Message[] = [];
  private reply: Message | null = null;
  private readonly calls = new Map<string, DynamicToolUIPart>();

  /** Text given again with the same id goes into the same message. */
  user(id: string, text: string, createdAt: number): void {
    const last = this.messages.at(-1);
    if (last?.role === "user" && last.id === id) last.text += `\n\n${text}`;
    else this.messages.push({ id, role: "user", text, createdAt });
    this.reply = null;
  }

  /** The agent's summary of an earlier record this one goes on from: not shown, but kept for continuing the chat. */
  summary(id: string, text: string, createdAt: number): void {
    this.messages.push({ id, role: "user", text, summary: true, createdAt });
    this.reply = null;
  }

  text(id: string, text: string, createdAt: number): void {
    const reply = this.current(id, createdAt);
    reply.text += text;
    reply.parts!.push({ type: "text", text });
  }

  /**
   * Shown as done, with no result until one comes: the record may have stopped before it did.
   * `title`: the agent's own words for it, for tools the chat view doesn't know.
   */
  call(id: string, toolCallId: string, toolName: string, input: unknown, createdAt: number, title?: string): void {
    const part: DynamicToolUIPart = { type: "dynamic-tool", toolCallId, toolName, title, state: "output-available", input: clip(input ?? {}), output: undefined };
    this.calls.set(toolCallId, part);
    this.current(id, createdAt).parts!.push(part);
  }

  result(toolCallId: string, output: string, failed: boolean): void {
    const call = this.calls.get(toolCallId);
    if (call) Object.assign(call, failed ? { state: "output-error", output: undefined, errorText: clip(output) } : { output: { output: clip(output) } });
  }

  private current(id: string, createdAt: number): Message {
    if (!this.reply) {
      this.reply = { id, role: "assistant", text: "", parts: [], createdAt };
      this.messages.push(this.reply);
    }
    return this.reply;
  }
}

/** A tool's result as text: as is, or the text in it (`output`, `content`, parts with `text`), or as JSON. */
export function outputText(output: unknown): string {
  const value = typeof output === "string" ? (parseJson(output) ?? output) : output;
  if (typeof value === "string") return value;
  const o = (value ?? {}) as Record<string, unknown>;
  const text = [o.output, o.content, o.contents, o.stdout, o.text].find((v) => typeof v === "string");
  if (typeof text === "string") return text;
  const parts = Array.isArray(value) ? value : Array.isArray(o.content) ? o.content : null;
  return parts ? parts.map((part: { text?: string }) => part?.text ?? "").join("\n") : JSON.stringify(value);
}

/** Long inputs and outputs (whole files, say) cut short for showing. */
export function clip<T>(value: T): T {
  if (typeof value === "string") return (value.length > 20_000 ? `${value.slice(0, 20_000)}\n…` : value) as T;
  if (Array.isArray(value)) return value.map(clip) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clip(v)])) as T;
  return value;
}

/** The worktree `dir` is in, or null: the deepest one, as one can sit inside another. */
export function owner(dir: string, worktrees: string[]): string | null {
  let found: string | null = null;
  for (const worktree of worktrees) {
    if ((dir === worktree || dir.startsWith(worktree + path.sep)) && worktree.length > (found?.length ?? -1)) found = worktree;
  }
  return found;
}

/** SQL for `column` being one of the worktrees or a folder in one, and its parameters. */
export function inWorktrees(column: string, worktrees: string[]): { sql: string; params: string[] } {
  return {
    sql: `(${worktrees.map(() => `${column} = ? OR substr(${column}, 1, length(?) + 1) = ? || '/'`).join(" OR ") || "0"})`,
    params: worktrees.flatMap((w) => [w, w, w]),
  };
}

/** A title from free text: its first line, cut short. */
export const oneLine = (text: string | null | undefined) => (text ?? "").trim().split("\n")[0].trim().slice(0, 200);

/** The lines of a log that parse as JSON, skipping ones cut off at a chunk's edge. */
export function* entries<T>(text: string): Generator<T> {
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      yield JSON.parse(line) as T;
    } catch {
      // cut off, or not JSON
    }
  }
}

/** The first and last `chunk` bytes of a file, or all of it in `head` when that's no more. */
export async function ends(file: string, size: number, chunk = 256 * 1024): Promise<{ head: string; tail: string }> {
  const handle = await open(file, "r");
  try {
    const read = async (position: number, length: number) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, position);
      return buffer.toString("utf8", 0, bytesRead);
    };
    return size <= 2 * chunk ? { head: await read(0, size), tail: "" } : { head: await read(0, chunk), tail: await read(size - chunk, chunk) };
  } finally {
    await handle.close();
  }
}

/** Where each log was read up to, and what it said so far. */
const logs = new Map<string, { offset: number; lines: number; transcript: Transcript; queue: Promise<unknown> }>();

/**
 * A chat log's messages: one JSON entry a line, given to `add` with its line number. Logs
 * only grow, so after the first time only what was added is read.
 */
export async function readLog(file: string, add: (transcript: Transcript, entry: object, line: string) => void): Promise<Message[]> {
  const log = logs.get(file) ?? { offset: 0, lines: 0, transcript: new Transcript(), queue: Promise.resolve() };
  // The few read last, for going back and forth: logs run to hundreds of MB.
  logs.delete(file);
  logs.set(file, log);
  if (logs.size > 4) logs.delete(logs.keys().next().value!);
  // One read of a log at a time, each going on from where the last stopped.
  const read = log.queue.then(async () => {
    const size = await stat(file).then((s) => s.size, () => null);
    if (size === null) throw gone();
    // Smaller than what was read: written anew, so start over.
    if (size < log.offset) Object.assign(log, { offset: 0, lines: 0, transcript: new Transcript() });
    log.offset = await eachLine(file, log.offset, (line) => {
      const entry = parseJson(line);
      if (entry && typeof entry === "object") add(log.transcript, entry, String(log.lines));
      log.lines++;
    });
    return log.transcript.messages;
  });
  log.queue = read.catch(() => {});
  return read;
}

/** The first thing `pick` finds in a file's lines, read from the start: in its first `limit` bytes. */
export async function firstLine<T>(file: string, pick: (line: string) => T | undefined, limit = 8 << 20): Promise<T | undefined> {
  const handle = await open(file, "r");
  try {
    const chunk = Buffer.alloc(1 << 20);
    let offset = 0;
    let rest = Buffer.alloc(0);
    while (offset < limit) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset + rest.length);
      if (bytesRead === 0) return undefined;
      const data = Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
      let from = 0;
      for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, from)) {
        const found = pick(data.toString("utf8", from, end));
        if (found !== undefined) return found;
        from = end + 1;
      }
      offset += from;
      rest = data.subarray(from);
    }
    return undefined;
  } finally {
    await handle.close();
  }
}

/**
 * Calls `onLine` with each whole line from byte `start` on, a chunk at a time so the app
 * stays responsive. Returns where the last whole line ended, to go on from there.
 */
async function eachLine(file: string, start: number, onLine: (line: string) => void): Promise<number> {
  const handle = await open(file, "r");
  try {
    const chunk = Buffer.alloc(1 << 20);
    let offset = start;
    let rest = Buffer.alloc(0);
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset + rest.length);
      if (bytesRead === 0) return offset;
      const data = Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
      let from = 0;
      for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, from)) {
        onLine(data.toString("utf8", from, end));
        from = end + 1;
      }
      offset += from;
      rest = data.subarray(from);
    }
  } finally {
    await handle.close();
  }
}

/** Runs `use` on a SQLite database another app keeps, opened read-only. */
export async function withDatabase<T>(file: string, use: (db: DatabaseSync) => T): Promise<T> {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return use(db);
  } finally {
    db.close();
  }
}

export const hasTable = (db: DatabaseSync, name: string) =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

/** A VS Code–style editor's settings folder (Cursor's, VS Code's), which keeps each workspace's state. */
export function editorUserDir(app: string): string {
  const home = homedir();
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", app, "User");
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), app, "User");
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"), app, "User");
}

/** Each workspace storage folder's workspace folder (null for none, e.g. a multi-root workspace). */
const workspaceFolders = new Map<string, string | null>();

/** An editor's workspaces whose folder is in one of the worktrees, with where each keeps its state. */
export async function workspacesIn(userDir: string, worktrees: string[]): Promise<{ storage: string; worktreePath: string }[]> {
  const root = path.join(userDir, "workspaceStorage");
  const found: { storage: string; worktreePath: string }[] = [];
  for (const name of await list(root)) {
    const storage = path.join(root, name);
    let folder = workspaceFolders.get(storage);
    if (folder === undefined) {
      const json = await readFile(path.join(storage, "workspace.json"), "utf8").then(parseJson, () => undefined);
      if (json === undefined) continue; // not written yet
      const uri = (json as { folder?: unknown } | null)?.folder;
      folder = typeof uri === "string" && uri.startsWith("file:") ? fileURLToPath(uri) : null;
      workspaceFolders.set(storage, folder);
    }
    const worktreePath = folder && owner(folder, worktrees);
    if (worktreePath) found.push({ storage, worktreePath });
  }
  return found;
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export const list = (dir: string) => readdir(dir).catch(() => [] as string[]);
export const mtime = (file: string) => stat(file).then((s) => s.mtimeMs, () => 0);

/** The same failure every few seconds is logged once. */
const logged = new Set<string>();
export function logOnce(message: string): void {
  if (logged.has(message)) return;
  logged.add(message);
  console.error(message);
}
