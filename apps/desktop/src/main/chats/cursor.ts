import path from "node:path";
import type { AgentThread } from "../../shared/types";
import { editorUserDir, gone, logOnce, oneLine, outputText, parseJson, Transcript, withDatabase, workspacesIn, type AgentSource } from "./shared";

/** A chat in a workspace's list of them. */
interface Head {
  composerId?: string;
  name?: string;
  createdAt?: number;
  lastUpdatedAt?: number;
  isArchived?: boolean;
  isDraft?: boolean;
}

/** A message: the user's (type 1) or a reply's text or tool call (type 2). */
interface Bubble {
  bubbleId?: string;
  type?: number;
  text?: string;
  toolFormerData?: { toolCallId?: string; name?: string; params?: string; rawArgs?: string; result?: string; status?: string };
}

const userDir = () => editorUserDir("Cursor");

/** A stored value as text: these databases keep JSON as text, or as bytes. */
const text = (value: unknown) => (value instanceof Uint8Array ? Buffer.from(value).toString("utf8") : String(value ?? ""));

/**
 * Cursor's editor: each workspace's database lists its chats ("composers"); the global one
 * has each chat and, in newer versions, each of its messages on its own.
 */
export const cursor: AgentSource = {
  async find(worktrees) {
    const found: AgentThread[] = [];
    for (const { storage, worktreePath } of await workspacesIn(userDir(), worktrees)) {
      try {
        const row = await withDatabase(path.join(storage, "state.vscdb"), (db) =>
          db.prepare("SELECT value FROM ItemTable WHERE key = 'composer.composerData'").get(),
        );
        const heads = ((parseJson(text((row as { value?: unknown } | undefined)?.value)) as { allComposers?: Head[] } | undefined)?.allComposers ?? []);
        for (const head of heads) {
          // Untitled ones were never sent.
          const title = oneLine(head.name);
          if (!head.composerId || !title || head.isArchived || head.isDraft) continue;
          const updatedAt = head.lastUpdatedAt ?? head.createdAt ?? 0;
          found.push({ id: head.composerId, agent: "cursor", worktreePath, title, createdAt: head.createdAt ?? updatedAt, updatedAt });
        }
      } catch (err) {
        // One workspace's database that can't be read leaves the others.
        if (!/database is locked|SQLITE_BUSY|no such table/.test(String(err))) logOnce(`Cursor chats: ${String(err)}`);
      }
    }
    return found;
  },

  async read(id) {
    return withDatabase(path.join(userDir(), "globalStorage", "state.vscdb"), (db) => {
      const value = (key: string) => parseJson(text((db.prepare("SELECT value FROM cursorDiskKV WHERE key = ?").get(key) as { value?: unknown } | undefined)?.value));
      const chat = value(`composerData:${id}`) as { conversation?: Bubble[]; fullConversationHeadersOnly?: { bubbleId: string }[]; createdAt?: number } | undefined;
      if (!chat) throw gone();
      // Older versions keep the messages in the chat; newer ones each under its own key.
      const bubbles = chat.conversation ?? (chat.fullConversationHeadersOnly ?? []).map((head) => value(`bubbleId:${id}:${head.bubbleId}`) as Bubble | undefined);
      const transcript = new Transcript();
      const at = chat.createdAt ?? 0;
      bubbles.forEach((bubble, i) => {
        const key = bubble?.bubbleId ?? String(i);
        if (bubble?.type === 1 && bubble.text?.trim()) transcript.user(key, bubble.text.trim(), at);
        if (bubble?.type !== 2) return;
        const tool = bubble.toolFormerData;
        if (tool) {
          const callId = tool.toolCallId ?? key;
          transcript.call(key, callId, tool.name ?? "tool", parseJson(tool.params ?? tool.rawArgs ?? "") ?? {}, at);
          if (tool.result !== undefined) transcript.result(callId, outputText(tool.result), tool.status === "error");
        } else if (bubble.text?.trim()) transcript.text(key, bubble.text, at);
      });
      return transcript.messages;
    });
  },
};
