import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { AgentThread } from "../../shared/types";
import { gone, inWorktrees, list, oneLine, outputText, owner, parseJson, readLog, withDatabase, type AgentSource, type Transcript } from "./shared";

interface Line {
  type?: string;
  timestamp?: string;
  payload?: {
    type?: string;
    role?: string;
    content?: { type?: string; text?: string }[];
    name?: string;
    arguments?: string;
    input?: string;
    call_id?: string;
    output?: unknown;
  };
}

/** Thread id -> its log, as last found. */
const logs = new Map<string, string>();

/** Codex: a SQLite database of threads, state_<version>.sqlite, and a log per thread. */
export const codex: AgentSource = {
  async find(worktrees) {
    const where = inWorktrees("cwd", worktrees);
    const rows = await withNewestDatabase(
      (db) =>
        db
          .prepare(
            // Not archived, and not a subagent's (whose source is a JSON object).
            `SELECT id, cwd, name, title, rollout_path, created_at * 1000 AS created, coalesce(updated_at_ms, updated_at * 1000) AS updated FROM threads
             WHERE archived = 0 AND source NOT LIKE '{%' AND ${where.sql}`,
          )
          .all(...where.params) as { id: string; cwd: string; name: string | null; title: string; rollout_path: string; created: number; updated: number }[],
    );
    const found = await Promise.all(
      (rows ?? []).map(async (row): Promise<AgentThread | null> => {
        const worktreePath = owner(row.cwd, worktrees);
        // Its name, which Codex gives it, else its first message.
        const title = oneLine(row.name || row.title);
        if (!worktreePath || !title) return null;
        // Its log is written as the chat goes on; the database less often.
        const written = await stat(row.rollout_path).then((s) => s.mtimeMs, () => 0);
        logs.set(row.id, row.rollout_path);
        const updatedAt = Math.max(Number(row.updated) || 0, written);
        return { id: row.id, agent: "codex", worktreePath, title, createdAt: Number(row.created) || updatedAt, updatedAt };
      }),
    );
    return found.filter((thread) => thread !== null);
  },

  async read(id) {
    const file =
      logs.get(id) ??
      (await withNewestDatabase((db) => (db.prepare("SELECT rollout_path FROM threads WHERE id = ?").get(id) as { rollout_path?: string } | undefined)?.rollout_path));
    if (!file) throw gone();
    return readLog(file, (transcript, entry, line) => add(transcript, entry as Line, line));
  },
};

async function withNewestDatabase<T>(use: (db: DatabaseSync) => T): Promise<T | null> {
  const home = process.env.CODEX_HOME ?? path.join(homedir(), ".codex");
  const newest = (await list(home))
    .map((name) => /^state_(\d+)\.sqlite$/.exec(name))
    .filter((match) => match !== null)
    .sort((a, b) => Number(b[1]) - Number(a[1]))[0];
  return newest ? withDatabase(path.join(home, newest[0]), use) : null;
}

function add(transcript: Transcript, { type, timestamp, payload: item }: Line, id: string): void {
  if (type !== "response_item" || !item) return;
  const at = Date.parse(timestamp ?? "") || 0;
  if (item.type === "message") {
    const said = (item.content ?? []).map((part) => part.text ?? "").join("");
    // Codex adds the folder, its AGENTS.md and the like as the user's.
    if (item.role === "user" && said.trim() && !/^\s*(<|# AGENTS\.md instructions)/.test(said)) transcript.user(id, said.trim(), at);
    else if (item.role === "assistant" && said.trim()) transcript.text(id, said, at);
  } else if ((item.type === "function_call" || item.type === "custom_tool_call") && item.call_id) {
    const input = item.type === "custom_tool_call" ? { input: item.input } : (parseJson(item.arguments ?? "") ?? { arguments: item.arguments });
    transcript.call(id, item.call_id, item.name ?? "tool", input, at);
  } else if ((item.type === "function_call_output" || item.type === "custom_tool_call_output") && item.call_id) {
    transcript.result(item.call_id, outputText(item.output), false);
  }
}
