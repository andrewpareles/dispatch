import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";
import { forAgent, userCall, weave } from "./spec";
import type { Question, Thread } from "./types";

/**
 * A spec's items and what's become of each, read from its chat: the spec view shows them, and the
 * main process goes by them (whether there's work left for a reply, which item a reply is on).
 * Nothing here loads the AI SDK, which is ESM-only, so the main process can use it too.
 *
 * - queued: not started yet, or opened again: by more from the user about it, or by their marking it not done ([undone n])
 * - in_progress: the agent said it's on it
 * - stopped: the agent was on it, and no reply is going
 * - done: the agent said so (item_status), or the user marked it done ([done n]), and nothing more's come about it since
 * - revoked: the user dropped it, whatever it was; taken back ([unrevoke n]), it's as it was
 *
 * Apart from where it stands, what the agent put to the user about it waits on them (`awaiting`): an item can be done and
 * still have something for them to see or answer.
 */
export type ItemState = "queued" | "in_progress" | "stopped" | "done" | "revoked";

/** Something the agent put to the user about an item, or the user's words about it once it was made. */
export type Followup =
  /** What it told them (tell_user). */
  | { kind: "note"; key: string; text: string }
  /** A visual it drew for them (show_widget), its HTML or SVG: as a note is, otherwise. */
  | { kind: "visual"; key: string; html: string }
  /** Questions with options to pick (ask_user_options). */
  | { kind: "options"; key: string; questions: Question[] }
  /** What it needs from them to go on (ask_user_text): in a few words, then in full (none from before it had one). */
  | { kind: "ask"; key: string; what: string; message?: string }
  /** A secret it asked for (ask_user_env_var), once given or not: waiting, it's one of the chat's requests. */
  | { kind: "secret"; key: string; name: string }
  /** What the user said about it ([text n]): a reply to what waited on them, or more for it. */
  | { kind: "reply"; key: string; text: string };

/** An item as the spec shows it, read from the chat. */
export interface Item {
  key: string;
  /** Its number; null for a message from before every message was numbered. */
  id: number | null;
  text: string;
  state: ItemState;
  /** What's been put to the user about it, and what they said about it, in order: all but what waits on them. */
  followups: Followup[];
  /** What waits on the user about it: what the agent told them (until they reply, or mark it done), its questions, and what it needs from them (until they reply). */
  awaiting: Followup[];
}

type Piece = UIMessage["parts"][number];
export type ToolPart = ToolUIPart | DynamicToolUIPart;

/** Whether a part is a tool call, as the AI SDK's isToolUIPart has it. */
export const isTool = (part: Piece): part is ToolPart => part.type.startsWith("tool-") || part.type === "dynamic-tool";

/** Tools as an earlier version named them, by the names they have now. */
const RENAMED: Record<string, string> = { ask_user: "ask_user_options", wait_for_user: "ask_user_text", request_env_var: "ask_user_env_var" };

/** A tool call's tool, as the AI SDK's getToolName has it, by the name it has now. */
export const toolName = (part: ToolPart): string => {
  const name = part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length);
  return RENAMED[name] ?? name;
};

/** What a tell_user call shows the user (spec mode's way of telling them something): its text, once it's all there. */
export function toldText(part: ToolPart): string | null {
  if (toolName(part) !== "tell_user" || part.state === "input-streaming") return null;
  const text = (part.input as { text?: unknown } | undefined)?.text;
  return typeof text === "string" && text.trim() ? text : null;
}

/**
 * What an item's line shows: revoked; waiting on the user (an orange dot: anything they're to see or answer, its secret
 * asked for, `asking`, too), though it's done; done; else in progress while a reply's going, and paused while none is.
 */
export function shownState(item: Item, replying: boolean, asking = false): "revoked" | "awaiting" | "done" | "in_progress" | "paused" {
  if (item.state === "revoked") return "revoked";
  if (asking || item.awaiting.length > 0) return "awaiting";
  if (item.state === "done") return "done";
  return replying ? "in_progress" : "paused";
}

/** Not to be worked on: done, or dropped. */
export const ended = (item: Item) => item.state === "done" || item.state === "revoked";

/** What the agent only showed the user (told them, or drew), which they mark done or reply to, and which holds nothing up. */
export const shown = (followup: Followup) => followup.kind === "note" || followup.kind === "visual";

/** Work left for the agent: not done or dropped, nor waiting on the user's answer (what it only showed them doesn't hold it up). */
export const open = (item: Item) => !ended(item) && !item.awaiting.some((followup) => !shown(followup));

/**
 * Whether the chat's newest reply was cut short: stopped, failed or out of steps, rather than ended as the agent ended it
 * (`finished`); or something for the agent's been sent since that has no reply.
 */
export function interrupted(messages: Thread["messages"]): boolean {
  const last = messages.map((m) => m.role).lastIndexOf("assistant");
  if (last < 0 || !messages[last].finished) return true;
  return messages.slice(last + 1).some((m) => m.role === "user" && forAgent(userCall(m.text)));
}

/** How an earlier version went on with an item, before the item's words. */
const RESUMED = "Go on with this, from where you stopped:\n\n";

const textOf = (m: UIMessage) => m.parts.map((part) => (part.type === "text" ? part.text : "")).join("");

/** A chat's messages as saved, as the AI SDK's messages. */
export function savedLog(messages: Thread["messages"]): UIMessage[] {
  return messages.map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] }));
}

/** The chat as saved, with the reply going or just ended (`live`) if it isn't saved yet, which took in the messages added as it ran where it did (see `weave`). */
export function logOf(thread: Thread, live: UIMessage | null): UIMessage[] {
  const saved = savedLog(thread.messages);
  // Where it began; and whether it goes on from the message before, a reply cut off partway (a retry), which it's that and more.
  const { from, resumes } = (live?.metadata ?? {}) as { from?: number; resumes?: boolean };
  const start = from !== undefined && resumes ? from - 1 : from;
  // Saved already (in pieces, if it took messages in): as saved.
  if (!live || from === undefined || start === undefined || saved.some((m, i) => (m.id === live.id && !(resumes && i === start)) || m.id.startsWith(`${live.id}-`))) return saved;
  const woven = weave(saved.slice(from), live.parts).map((piece, i): UIMessage => ("user" in piece ? piece.user : { id: `${live.id}-${i}`, role: "assistant", parts: piece.parts }));
  return [...saved.slice(0, start), ...woven];
}

/**
 * The spec's items, from the chat: each first "[text n] …" one, and what's become of it, from what the
 * user did with it (more text about it, "[revoke n]", "[unrevoke n]", "[done n]") and what the agent's tools said
 * about it by its number (item_status, and what they put to the user: tell_user, ask_user_options,
 * ask_user_text, ask_user_env_var). More text about one is a reply to what waits on the user about it,
 * which then no longer waits; or, with none, more for it; either way it's open again. `replying`:
 * whether a reply's going, which an item it said it's on is still being worked on in.
 */
export function specOf(log: UIMessage[], replying: boolean): Item[] {
  const items: Item[] = [];
  const byId = new Map<number, Item>();
  // From before every message was numbered: the newest with no number, what "[response] …" is about; and while the agent
  // replies to it, that one. Those sent since the last reply: the next reads them all, though it's about the newest.
  let unnumbered: Item | null = null;
  let answering: Item | null = null;
  let unread: Item[] = [];
  // What each revoked one was, which taking it back brings back.
  const before = new Map<Item, ItemState>();
  const said = (item: Item, key: string, text: string) => {
    // Answers to its questions, as their card sends them ("Which host? Fly", a line each): shown alone, under the questions.
    const asked = item.awaiting.flatMap((f) => (f.kind === "options" ? f.questions.map((q) => `${q.question} `) : []));
    const shown = text
      .split("\n")
      .map((line) => line.slice(asked.find((q) => line.startsWith(q))?.length ?? 0))
      .join("\n");
    item.followups.push(...item.awaiting, ...(shown ? [{ kind: "reply" as const, key, text: shown }] : []));
    item.awaiting = [];
    item.state = "queued";
  };
  for (const m of log) {
    if (m.role === "user") {
      const text = textOf(m);
      // Pausing or resuming an item, from when items could be: nothing now.
      if (/^\[(?:pause|resume) \d+\]$/.test(text.trim())) continue;
      const call = userCall(text);
      if (call.name === "message") {
        // The chat went on past those with no number before it: none waits on the user any more.
        for (const item of items) {
          if (item.id !== null || item.awaiting.length === 0) continue;
          item.followups.push(...item.awaiting);
          item.awaiting = [];
          item.state = "done";
        }
        // An earlier version going on with one: that one.
        const resumed = text.startsWith(RESUMED) ? items.filter((i) => i.id === null && i.text === text.slice(RESUMED.length)).at(-1) : undefined;
        if (resumed) resumed.state = "stopped";
        else items.push({ key: m.id, id: null, text: call.text, state: "stopped", followups: [], awaiting: [] });
        answering = unnumbered = resumed ?? (items.at(-1) as Item);
        unread.push(answering);
        continue;
      }
      if (call.name === "reply") {
        if (unnumbered) {
          said(unnumbered, m.id, call.text);
          unread.push((answering = unnumbered));
        }
        continue;
      }
      answering = null;
      // Going on from where it was stopped: the agent says what it's on again.
      if (call.name === "keep going") continue;
      const item = byId.get(call.id);
      if (call.name === "text") {
        if (item) said(item, m.id, call.text);
        else {
          const made: Item = { key: m.id, id: call.id, text: call.text, state: "queued", followups: [], awaiting: [] };
          items.push(made);
          byId.set(call.id, made);
        }
        continue;
      }
      if (!item) continue;
      if (call.name === "unrevoke") {
        if (item.state === "revoked") item.state = before.get(item) ?? "queued";
        continue;
      }
      if (item.state === "revoked") continue;
      if (call.name === "revoke") {
        // Dropped, whatever it was: nothing about it waits on the user any more.
        before.set(item, item.state);
        item.state = "revoked";
        item.followups.push(...item.awaiting);
        item.awaiting = [];
        continue;
      }
      // Marked not done after all: open again, for the agent to finish.
      if (call.name === "undone") {
        if (item.state === "done") item.state = "queued";
        continue;
      }
      // Marked done: what the agent showed them about it, seen; what it asked them still waits for their answer.
      item.state = "done";
      item.followups.push(...item.awaiting.filter(shown));
      item.awaiting = item.awaiting.filter((f) => !shown(f));
      continue;
    }
    for (const part of m.parts) {
      if (!isTool(part) || part.state === "input-streaming") continue;
      const name = toolName(part);
      const input = (part.input ?? {}) as { id?: unknown; status?: unknown; questions?: unknown; awaiting?: unknown; message?: unknown; name?: unknown; html?: unknown };
      // The item it's about, by its number: what it says about one shows under it, and nothing else does. Said with none in a
      // reply to a message with no number, it's about that message.
      const item = typeof input.id === "number" ? byId.get(input.id) : (answering ?? undefined);
      if (!item || item.state === "revoked") continue;
      if (name === "item_status") {
        // As an earlier version had them too: working, and irrelevant (done with, as done is).
        if (input.status === "in_progress" || input.status === "working") item.state = "in_progress";
        else if (input.status === "done" || input.status === "irrelevant") item.state = "done";
      } else if (name === "tell_user") {
        const text = toldText(part);
        if (text) item.awaiting.push({ kind: "note", key: part.toolCallId, text });
      } else if (name === "show_widget" && part.state !== "output-error" && typeof input.html === "string" && input.html.trim()) {
        item.awaiting.push({ kind: "visual", key: part.toolCallId, html: input.html });
      } else if (name === "ask_user_options" && part.state !== "output-error" && Array.isArray(input.questions)) {
        // Asked in a chat, not a spec, its questions wait for their answers in a card of their own, below the items, and once
        // answered there, they're answered: nothing waits under an item.
        const answers = part.state === "output-available" ? (part.output as { answers?: unknown } | undefined)?.answers : undefined;
        if ((typeof input.id !== "number" && part.state === "input-available") || (answers && typeof answers === "object")) continue;
        item.awaiting.push({ kind: "options", key: part.toolCallId, questions: input.questions as Question[] });
      } else if (name === "ask_user_text" && part.state !== "output-error" && typeof input.awaiting === "string") {
        const message = typeof input.message === "string" && input.message.trim() ? input.message : undefined;
        item.awaiting.push({ kind: "ask", key: part.toolCallId, what: input.awaiting, ...(message && { message }) });
      } else if (name === "ask_user_env_var" && (part.state === "output-available" || part.state === "output-error") && typeof input.name === "string") {
        item.followups.push({ kind: "secret", key: part.toolCallId, name: input.name });
      }
    }
    // A reply to messages with no number: done with them, once it's read, unless they wait on the user.
    for (const item of answering ? [...unread, answering] : unread) if (item.awaiting.length === 0) item.state = "done";
    unread = [];
  }
  // Left in progress with no reply going: stopped.
  if (!replying) for (const item of items) if (item.state === "in_progress") item.state = "stopped";
  return items;
}
