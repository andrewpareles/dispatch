import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { hasTable, inWorktrees, oneLine, outputText, owner, parseJson, Transcript, withDatabase, type AgentSource } from "./shared";

/** A tool call as OpenCode keeps it, in either of its layouts. */
interface Tool {
  status?: string;
  input?: unknown;
  /** The older layout's result, or error. */
  output?: string;
  error?: string;
  /** The newer layout's result: parts with text. */
  content?: unknown;
  title?: string;
}

const database = () => path.join(process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local", "share"), "opencode", "opencode.db");

/**
 * OpenCode: one SQLite database. Its newer layout (session_v2, session_message) has every
 * session, older ones copied in; before it, sessions had messages made of parts.
 */
export const opencode: AgentSource = {
  async find(worktrees) {
    if (!(await stat(database()).then((s) => s.isFile(), () => false))) return [];
    return withDatabase(database(), (db) => {
      const newer = hasTable(db, "session_v2");
      const where = inWorktrees("directory", worktrees);
      // Not archived, and not a subagent's (which has a parent).
      const rows = db
        .prepare(
          `SELECT id, directory, title, time_created, time_updated FROM ${newer ? "session_v2" : "session"}
           WHERE parent_id IS NULL AND time_archived IS NULL AND ${where.sql}`,
        )
        .all(...where.params) as { id: string; directory: string; title: string | null; time_created: number; time_updated: number }[];
      // Untitled until OpenCode names it after the first message: that message, or left out if none.
      const first = newer
        ? db.prepare("SELECT json_extract(data, '$.text') AS text FROM session_message WHERE session_id = ? AND type = 'user' ORDER BY seq LIMIT 1")
        : db.prepare(
            `SELECT json_extract(p.data, '$.text') AS text FROM message m JOIN part p ON p.message_id = m.id
             WHERE m.session_id = ? AND json_extract(m.data, '$.role') = 'user' AND json_extract(p.data, '$.type') = 'text'
             ORDER BY m.time_created, p.id LIMIT 1`,
          );
      return rows.flatMap((row) => {
        const worktreePath = owner(row.directory, worktrees);
        const title = oneLine(row.title || (first.get(row.id) as { text?: string } | undefined)?.text);
        const updatedAt = Number(row.time_updated) || 0;
        return worktreePath && title
          ? [{ id: row.id, agent: "opencode" as const, worktreePath, title, createdAt: Number(row.time_created) || updatedAt, updatedAt }]
          : [];
      });
    });
  },

  async read(id) {
    return withDatabase(database(), (db) => {
      const transcript = new Transcript();
      const json = (text: unknown) => (parseJson(String(text)) ?? {}) as Record<string, unknown>;
      const rows = hasTable(db, "session_message")
        ? (db.prepare("SELECT id, type, time_created AS at, data FROM session_message WHERE session_id = ? ORDER BY seq").all(id) as { id: string; type: string; at: number; data: string }[])
        : [];
      for (const row of rows) {
        const data = json(row.data);
        if (row.type === "user" && typeof data.text === "string" && data.text.trim()) transcript.user(row.id, data.text.trim(), row.at);
        if (row.type !== "assistant") continue;
        for (const item of (Array.isArray(data.content) ? data.content : []) as { type?: string; text?: string; id?: string; name?: string; state?: Tool }[]) {
          if (item.type === "text" && item.text?.trim()) transcript.text(row.id, item.text, row.at);
          else if (item.type === "tool" && item.id) addTool(transcript, row.id, item.id, item.name, item.state, row.at);
        }
      }
      if (rows.length > 0 || !hasTable(db, "part")) return transcript.messages;
      // The older layout.
      const parts = db
        .prepare(
          `SELECT m.id AS message, m.time_created AS at, json_extract(m.data, '$.role') AS role, p.id, p.data FROM message m
           JOIN part p ON p.message_id = m.id WHERE m.session_id = ? ORDER BY m.time_created, p.id`,
        )
        .all(id) as { message: string; at: number; role: string; id: string; data: string }[];
      for (const row of parts) {
        const part = json(row.data) as { type?: string; text?: string; synthetic?: boolean; tool?: string; callID?: string; state?: Tool };
        if (part.type === "text" && part.text?.trim() && !part.synthetic) {
          if (row.role === "user") transcript.user(row.message, part.text.trim(), row.at);
          else transcript.text(row.message, part.text, row.at);
        } else if (part.type === "tool") addTool(transcript, row.message, part.callID ?? row.id, part.tool, part.state, row.at);
      }
      return transcript.messages;
    });
  },
};

function addTool(transcript: Transcript, message: string, id: string, name: string | undefined, state: Tool | undefined, at: number): void {
  transcript.call(message, id, name ?? "tool", state?.input, at, state?.title || undefined);
  if (state?.status === "completed") transcript.result(id, state.output ?? outputText(state.content ?? ""), false);
  else if (state?.status === "error") transcript.result(id, state.error ?? outputText(state.content ?? ""), true);
}
