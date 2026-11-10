import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { AgentThread } from "../../shared/types";
import { ends, entries, firstLine, gone, list, oneLine, owner, parseJson, readLog, type AgentSource, type Transcript } from "./shared";

interface Entry {
  type?: string;
  subtype?: string;
  uuid?: string;
  timestamp?: string;
  cwd?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  isVisibleInTranscriptOnly?: boolean;
  customTitle?: string;
  aiTitle?: string;
  summary?: string;
  message?: { content?: string | Block[] };
}

interface Block {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: string | { type?: string; text?: string }[];
  is_error?: boolean;
}

const projects = () => path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), ".claude"), "projects");

/** Each session log's folder, title and start, until the log changes. */
const sessions = new Map<string, { size: number; mtimeMs: number; session: { cwd: string; title: string; started: number } | null }>();
/** Session id -> its log, as last found. */
const logs = new Map<string, string>();
/** How each log starts, once it has a message: its first message's id, and whether that's a summary of an earlier log. */
const starts = new Map<string, { first: string; continued: boolean }>();

/** A session's log, and how it starts. */
interface Log {
  thread: AgentThread;
  first: string | null;
  continued: boolean;
}

/** Claude Code: a log per session, in projects/<the folder's path, non-alphanumerics as "-">/<session id>.jsonl. */
export const claude: AgentSource = {
  async find(worktrees) {
    const root = projects();
    // Long paths are cut at 200 characters, plus a hash. A worktree's subfolders' names start
    // the same, and so can other folders' (`/a/b-c` for `/a/b`): the log's own record of its
    // folder tells them apart.
    const keys = worktrees.map((w) => w.replace(/[^a-zA-Z0-9]/g, "-").slice(0, 200));
    const dirs = (await list(root)).filter((dir) => keys.some((key) => dir === key || dir.startsWith(`${key}-`)));
    const found = await Promise.all(
      dirs.map(async (dir) =>
        Promise.all(
          (await list(path.join(root, dir)))
            // agent-*: subagents' logs, in older versions.
            .filter((name) => name.endsWith(".jsonl") && !name.startsWith("agent-"))
            .map(async (name): Promise<Log | null> => {
              const file = path.join(root, dir, name);
              const info = await stat(file).catch(() => null);
              const session = info && (await describe(file, info.size, info.mtimeMs));
              const worktreePath = session && owner(session.cwd, worktrees);
              if (!info || !session || !worktreePath) return null;
              const id = name.slice(0, -".jsonl".length);
              logs.set(id, file);
              const start = await startOf(file);
              const thread: AgentThread = { id, agent: "claude", worktreePath, title: session.title, createdAt: session.started || info.mtimeMs, updatedAt: info.mtimeMs };
              return { thread, first: start?.first ?? null, continued: start?.continued ?? false };
            }),
        ),
      ),
    );
    return conversations(found.flat().filter((log) => log !== null));
  },

  async read(id) {
    const file = logs.get(id) ?? (await findLog(id));
    if (!file) throw gone();
    return readLog(file, (transcript, entry, line) => add(transcript, entry as Entry, line));
  },
};

/**
 * The folder a session ran in, when it started and its title, from the start and end of its
 * log: the name it was given, else the title Claude wrote, else the first message. Sessions
 * with neither a name nor a message from the user were never used, and are left out.
 */
async function describe(file: string, size: number, mtimeMs: number) {
  const cached = sessions.get(file);
  if (cached?.size === size && cached.mtimeMs === mtimeMs) return cached.session;
  const { head, tail } = await ends(file, size);
  let cwd: string | undefined;
  let prompt: string | undefined;
  let started = 0;
  // Written again as the session goes on, so the last one is the latest.
  const titles: Record<string, string | undefined> = {};
  for (const entry of entries<Entry>(head + "\n" + tail)) {
    cwd ??= entry.cwd;
    prompt ??= typed(entry) ?? undefined;
    started ||= Date.parse(entry.timestamp ?? "") || 0;
    if (entry.type === "custom-title" || entry.type === "ai-title" || entry.type === "summary") {
      titles[entry.type] = entry.customTitle ?? entry.aiTitle ?? entry.summary ?? titles[entry.type];
    }
  }
  const title = oneLine(titles["custom-title"] ?? titles["ai-title"] ?? titles.summary ?? prompt);
  // A name, or else a message typed: a long session's can both be past the parts read.
  const session = cwd && title ? { cwd, title, started } : null;
  sessions.set(file, { size, mtimeMs, session });
  return session;
}

/** What the user typed, if this is their message: not a tool result, a command, or a note Claude Code added. */
function typed(entry: Entry): string | null {
  if (entry.type !== "user" || entry.isMeta || entry.isSidechain || entry.isCompactSummary || entry.isVisibleInTranscriptOnly) return null;
  const content = entry.message?.content;
  const texts = typeof content === "string" ? [content] : (content ?? []).map((block) => (block.type === "text" ? (block.text ?? "") : ""));
  // Commands, their output and reminders come wrapped in tags; interruptions in brackets.
  const kept = texts.filter((text) => text.trim() && !/^\s*(<|\[Request interrupted)/.test(text));
  return kept.length > 0 ? kept.join("\n\n").trim() : null;
}

/**
 * Claude Code copies a conversation into a new log when it's resumed (starting with the same
 * message) or continued once it ran out of context (starting with a summary, under the same
 * name). Each conversation shows once: as its newest log, from when the conversation started.
 */
function conversations(found: Log[]): AgentThread[] {
  const groups: AgentThread[][] = [];
  const byFirst = new Map<string, AgentThread[]>();
  const byName = new Map<string, AgentThread[]>();
  for (const log of [...found].sort((a, b) => a.thread.createdAt - b.thread.createdAt)) {
    const name = `${log.thread.worktreePath}\n${log.thread.title}`;
    let group = (log.first && byFirst.get(log.first)) || (log.continued ? byName.get(name) : undefined);
    if (group) group.push(log.thread);
    else groups.push((group = [log.thread]));
    if (log.first) byFirst.set(log.first, group);
    byName.set(name, group);
  }
  return groups.map((group) => {
    const newest = group.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
    return { ...newest, createdAt: Math.min(...group.map((t) => t.createdAt)) };
  });
}

/** How a log starts; its first message can come after large file snapshots. */
async function startOf(file: string): Promise<{ first: string; continued: boolean } | undefined> {
  const known = starts.get(file);
  if (known) return known;
  const start = await firstLine(file, (line) => {
    if (!line.includes('"uuid"')) return undefined;
    const entry = parseJson(line) as Entry | undefined;
    return entry?.uuid ? { first: entry.uuid, continued: entry.type === "system" && entry.subtype === "compact_boundary" } : undefined;
  }).catch(() => undefined);
  if (start) starts.set(file, start);
  return start;
}

async function findLog(id: string): Promise<string | null> {
  for (const dir of await list(projects())) {
    const file = path.join(projects(), dir, `${id}.jsonl`);
    if (await stat(file).then((s) => s.isFile(), () => false)) return file;
  }
  return null;
}

function add(transcript: Transcript, entry: Entry, line: string): void {
  if (entry.isSidechain) return;
  const id = entry.uuid ?? line;
  const at = Date.parse(entry.timestamp ?? "") || 0;
  const blocks = Array.isArray(entry.message?.content) ? entry.message.content : [];
  if (entry.type === "user") {
    // A log continued from an earlier one starts with Claude Code's summary of it.
    if (entry.isCompactSummary && transcript.messages.length === 0) transcript.summary(id, blockText(entry.message?.content), at);
    const prompt = typed(entry);
    if (prompt) transcript.user(id, prompt, at);
    // Tool results come back as the user's turn.
    for (const block of blocks) {
      if (block.type === "tool_result" && block.tool_use_id) transcript.result(block.tool_use_id, blockText(block.content), block.is_error === true);
    }
  } else if (entry.type === "assistant") {
    for (const block of blocks) {
      if (block.type === "text" && block.text?.trim()) transcript.text(id, block.text, at);
      else if (block.type === "tool_use" && block.id) transcript.call(id, block.id, block.name ?? "tool", block.input, at);
    }
  }
}

const blockText = (content: Block["content"]) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n"));
