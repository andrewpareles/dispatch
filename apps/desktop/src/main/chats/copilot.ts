import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { AgentThread } from "../../shared/types";
import { editorUserDir, entries, gone, list, oneLine, parseJson, Transcript, workspacesIn, type AgentSource } from "./shared";

interface Session {
  sessionId?: string;
  customTitle?: string;
  creationDate?: number;
  lastMessageDate?: number;
  requests?: Request[];
}

interface Request {
  requestId?: string;
  timestamp?: number;
  message?: { text?: string };
  /** Markdown (`value`, no `kind`), tool calls, file edits, and things not shown (thinking, progress). */
  response?: {
    kind?: string;
    value?: unknown;
    toolCallId?: string;
    toolId?: string;
    invocationMessage?: unknown;
    pastTenseMessage?: unknown;
    toolSpecificData?: { commandLine?: { original?: string } };
    uri?: { path?: string; fsPath?: string };
    inlineReference?: { path?: string; fsPath?: string; uri?: { path?: string } };
    name?: string;
  }[];
}

/** VS Code and its Insiders build, where Copilot Chat keeps its chats. */
const EDITORS = ["Code", "Code - Insiders"];

/** Each session file, until it changes. */
const sessions = new Map<string, { size: number; mtimeMs: number; session: Session | null }>();
/** Session id -> its file, as last found. */
const files = new Map<string, string>();

/** GitHub Copilot Chat in VS Code: a file per chat in each workspace's chatSessions folder. */
export const copilot: AgentSource = {
  async find(worktrees) {
    const found: AgentThread[] = [];
    for (const editor of EDITORS) {
      for (const { storage, worktreePath } of await workspacesIn(editorUserDir(editor), worktrees)) {
        const dir = path.join(storage, "chatSessions");
        for (const name of await list(dir)) {
          if (!/\.jsonl?$/.test(name)) continue;
          const file = path.join(dir, name);
          const loaded = await load(file);
          const asked = loaded?.session.requests?.find((r) => r.message?.text?.trim());
          if (!loaded || !asked) continue; // never sent
          const { session, mtimeMs } = loaded;
          const id = session.sessionId ?? name.replace(/\.jsonl?$/, "");
          files.set(id, file);
          const title = oneLine(session.customTitle || asked.message?.text);
          const updatedAt = Math.max(session.lastMessageDate ?? 0, mtimeMs);
          found.push({ id, agent: "copilot", worktreePath, title, createdAt: session.creationDate ?? asked.timestamp ?? updatedAt, updatedAt });
        }
      }
    }
    return found;
  },

  async read(id) {
    const file = files.get(id);
    const session = file && (await load(file))?.session;
    if (!session) throw gone();
    const transcript = new Transcript();
    (session.requests ?? []).forEach((request, i) => {
      const key = request.requestId ?? String(i);
      const at = request.timestamp ?? 0;
      if (request.message?.text?.trim()) transcript.user(`${key}:asked`, request.message.text.trim(), at);
      // Markdown comes in pieces; each run of them is one text.
      let text = "";
      const flush = () => {
        if (text.trim()) transcript.text(`${key}:reply`, text, at);
        text = "";
      };
      for (const item of request.response ?? []) {
        if (item.kind === undefined || item.kind === "markdownContent") text += markdown(item.value);
        else if (item.kind === "inlineReference") text += `\`${item.name ?? path.basename(uriPath(item.inlineReference) ?? "")}\``;
        else if (item.kind === "toolInvocationSerialized") {
          flush();
          const command = item.toolSpecificData?.commandLine?.original;
          const title = plain(markdown(item.pastTenseMessage) || markdown(item.invocationMessage));
          transcript.call(`${key}:reply`, item.toolCallId ?? `${key}:${transcript.messages.length}`, item.toolId ?? "tool", command ? { command } : {}, at, title || undefined);
        } else if (item.kind === "textEditGroup") {
          flush();
          const file = uriPath(item.uri);
          transcript.call(`${key}:reply`, `${key}:edit:${file}`, "edit", { path: file }, at, `Edit ${path.basename(file ?? "")}`);
        }
      }
      flush();
    });
    return transcript.messages;
  },
};

/**
 * A session file as the chat is now: the whole session (.json), or a first state and changes
 * to it (.jsonl): set a value (kind 1) or add to a list (kind 2) at a path, or remove (kind 3).
 */
async function load(file: string): Promise<{ session: Session; mtimeMs: number } | null> {
  const info = await stat(file).catch(() => null);
  if (!info) return null;
  const cached = sessions.get(file);
  if (cached?.size !== info.size || cached.mtimeMs !== info.mtimeMs) {
    const text = await readFile(file, "utf8").catch(() => "");
    const session = (file.endsWith(".jsonl") ? replay(text) : parseJson(text)) as Session | null;
    sessions.set(file, { size: info.size, mtimeMs: info.mtimeMs, session: session && typeof session === "object" ? session : null });
  }
  const session = sessions.get(file)!.session;
  return session && { session, mtimeMs: info.mtimeMs };
}

function replay(text: string): unknown {
  let state: unknown = null;
  for (const change of entries<{ kind?: number; k?: (string | number)[]; v?: unknown; i?: number }>(text)) {
    if (change.kind === 0) {
      state = change.v;
      continue;
    }
    if (!Array.isArray(change.k) || change.k.length === 0) continue;
    const parent = change.k.slice(0, -1).reduce<unknown>((at, key) => (at as Record<string | number, unknown> | undefined)?.[key], state) as
      | Record<string | number, unknown>
      | undefined;
    const key = change.k.at(-1)!;
    if (!parent || typeof parent !== "object") continue;
    if (change.kind === 1) parent[key] = change.v;
    else if (change.kind === 2) {
      const list = Array.isArray(parent[key]) ? (parent[key] as unknown[]) : (parent[key] = []) as unknown[];
      // From index `i` on, it's replaced.
      if (typeof change.i === "number") list.length = Math.min(list.length, change.i);
      list.push(...(Array.isArray(change.v) ? change.v : []));
    } else if (change.kind === 3) delete parent[key];
  }
  return state;
}

/** Markdown, given as a string or as `{ value }`. */
const markdown = (value: unknown): string =>
  typeof value === "string" ? value : typeof (value as { value?: unknown } | null)?.value === "string" ? (value as { value: string }).value : "";

/** Markdown links as their text, or a linked file's name. */
const plain = (text: string) =>
  text.replace(/\[([^\]]*)\]\(([^)]*)\)/g, (_, label: string, url: string) => label || path.basename(decodeURIComponent(url.replace(/#.*$/, ""))));

const uriPath = (uri: { path?: string; fsPath?: string; uri?: { path?: string } } | undefined) => uri?.fsPath ?? uri?.path ?? uri?.uri?.path;
