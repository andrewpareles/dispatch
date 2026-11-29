import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";
import { parseSpec, weave } from "./spec";
import type { Question, Thread } from "./types";

/**
 * A spec's items and what's become of each, read from its chat: the spec view shows them, and the
 * main process goes by them (whether there's work left for a reply, which item a reply is on).
 * Nothing here loads the AI SDK, which is ESM-only, so the main process can use it too.
 *
 * - queued: not started yet, or sent back to
 * - working: the agent said it's on it
 * - waiting: the agent waits on the user for it
 * - paused: the user paused it
 * - stopped: the agent was on it, and no reply is going
 * - done
 * - revoked: the user dropped it
 */
export type ItemState = "queued" | "working" | "waiting" | "paused" | "stopped" | "done" | "revoked";

/** What the agent put to the user about an item: something it told them, questions, or what it waits on them for. */
export type Shown =
  | { kind: "note"; key: string; text: string }
  | { kind: "questions"; key: string; questions: Question[] }
  | { kind: "waiting"; key: string; what: string };

/** Questions the agent asked, or what it waited for, with the user's answers: as Full response shows them. */
export interface Answered {
  key: string;
  pairs: { asked: string; answer: string }[];
}

/** Something that went on in the chat, as Full response shows it: a reply's parts, a reply of the user's, or questions answered. */
export type Entry = UIMessage | Answered;

/** An item as the spec shows it, read from the chat. */
export interface Item {
  key: string;
  /** Its number; null for a message written outside spec mode. */
  id: number | null;
  text: string;
  state: ItemState;
  /** Under it: the latest thing the agent put to the user about it by its number (questions or a wait over what it told them after), until they reply about it. */
  shown: Shown | null;
}

type Piece = UIMessage["parts"][number];
export type ToolPart = ToolUIPart | DynamicToolUIPart;

/** Whether a part is a tool call, as the AI SDK's isToolUIPart has it. */
export const isTool = (part: Piece): part is ToolPart => part.type.startsWith("tool-") || part.type === "dynamic-tool";

/** A tool call's tool, as the AI SDK's getToolName has it. */
export const toolName = (part: ToolPart): string => (part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length));

/** What a tell_user call shows the user (spec mode's way of telling them something): its text, once it's all there. */
export function toldText(part: ToolPart): string | null {
  if (toolName(part) !== "tell_user" || part.state === "input-streaming") return null;
  const text = (part.input as { text?: unknown } | undefined)?.text;
  return typeof text === "string" && text.trim() ? text : null;
}

/** What an item's line shows of its state: done, paused or revoked as such; the rest as being worked on while a reply's going, and as nothing while none is. */
export function shownState(state: ItemState, replying: boolean): "done" | "paused" | "revoked" | "working" | null {
  if (state === "done" || state === "paused" || state === "revoked") return state;
  return replying ? "working" : null;
}

/** Not to be worked on: done, or dropped. */
export const ended = (item: Item) => item.state === "done" || item.state === "revoked";

/** Work left for the agent: not done, dropped, paused, or waiting on the user. */
export const open = (item: Item) => item.state === "queued" || item.state === "working" || item.state === "stopped";

/** How an earlier version went on with an item, before the item's words. */
const RESUMED = "Go on with this, from where you stopped:\n\n";

const textOf = (m: UIMessage) => m.parts.map((part) => (part.type === "text" ? part.text : "")).join("");

const asks = (part: Piece | undefined) => !!part && isTool(part) && (toolName(part) === "ask_user" || toolName(part) === "wait_for_user");

/** A part of a reply (the message `key`), into Full response; what it asked, on its own rather than among its other tool calls, so its answers can take its place. */
function addPart(full: Entry[], key: string, part: Piece) {
  const last = full.at(-1);
  if (last && "role" in last && last.role === "assistant" && !asks(part) && !asks(last.parts.at(-1))) last.parts.push(part);
  else full.push({ id: `${key}-${full.length}`, role: "assistant", parts: [part] });
}

/**
 * What was asked and answered, from what showed and the user's reply: each question with its answer
 * if the reply has one for each (answering here sends "question answer", a line each), or else all
 * of them with the reply.
 */
function answered(shown: Exclude<Shown, { kind: "note" }>, reply: string): Answered["pairs"] {
  if (shown.kind === "waiting") return [{ asked: shown.what, answer: reply }];
  const lines = reply.split("\n");
  const answers = shown.questions.map((q) => lines.find((line) => line.startsWith(`${q.question} `))?.slice(q.question.length + 1));
  if (answers.every((a) => a !== undefined)) return shown.questions.map((q, i) => ({ asked: q.question, answer: answers[i] as string }));
  return [{ asked: shown.questions.map((q) => q.question).join("\n"), answer: reply }];
}

/** What the user replied about an item, in Full response. */
const said = (m: UIMessage, text: string): UIMessage => ({ id: m.id, role: "user", parts: [{ type: "text", text }] });

/** A chat's messages as saved, as the AI SDK's messages. */
export function savedLog(messages: Thread["messages"]): UIMessage[] {
  return messages.map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] }));
}

/** The chat as saved, with the reply going or just ended (`live`) if it isn't saved yet, which took in the messages added as it ran where it did (see `weave`). */
export function logOf(thread: Thread, live: UIMessage | null): UIMessage[] {
  const saved = savedLog(thread.messages);
  const from = (live?.metadata as { from?: number } | undefined)?.from;
  // Saved already (in pieces, if it took messages in): as saved.
  if (!live || from === undefined || saved.some((m) => m.id === live.id || m.id.startsWith(`${live.id}-`))) return saved;
  const woven = weave(saved.slice(from), live.parts).map((piece, i): UIMessage => ("user" in piece ? piece.user : { id: `${live.id}-${i}`, role: "assistant", parts: piece.parts }));
  return [...saved.slice(0, from), ...woven];
}

/**
 * The spec's items, from the chat: each "[n] …" message one, and what's become of it, from what
 * the user did with it ("[pause n]", "[resume n]", "[revoke n]", "[response n] …") and what the
 * agent's tools said about it by its number (item_status, tell_user, ask_user, wait_for_user).
 * And the chat, one for all of them, as Full response shows it: what the agent did, what it told
 * and asked the user once that's no longer under an item, and what the user replied. `replying`:
 * whether a reply's going, which an item it said it's on is still being worked on in.
 */
export function specOf(log: UIMessage[], replying: boolean): { items: Item[]; full: Entry[] } {
  const items: Item[] = [];
  const byId = new Map<number, Item>();
  let full: Entry[] = [];
  // The newest item with no number: what "[response] …" is about. And while the agent replies to it, that one.
  let unnumbered: Item | null = null;
  let answering: Item | null = null;
  for (const m of log) {
    if (m.role === "user") {
      const text = textOf(m);
      const spec = parseSpec(text);
      if (!spec) {
        // Written outside spec mode: the replies after it are to it. The chat went on past those
        // before it: none waits on the user any more.
        for (const item of items) {
          if (item.id !== null || item.state !== "waiting") continue;
          item.state = "done";
          if (item.shown?.kind !== "note") item.shown = null;
        }
        // An earlier version going on with an item: that item, and in Full response.
        const resumed = text.startsWith(RESUMED) ? items.filter((i) => i.id === null && i.text === text.slice(RESUMED.length)).at(-1) : undefined;
        if (resumed) {
          resumed.state = "stopped";
          resumed.shown = null;
          full.push(said(m, text));
        } else items.push({ key: m.id, id: null, text, state: "stopped", shown: null });
        answering = unnumbered = resumed ?? (items.at(-1) as Item);
        continue;
      }
      answering = null;
      if (spec.kind === "item") {
        const item: Item = { key: m.id, id: spec.id, text: spec.text, state: "queued", shown: null };
        items.push(item);
        byId.set(spec.id, item);
        continue;
      }
      const item = spec.id === null ? unnumbered : byId.get(spec.id);
      if (!item) continue;
      if (spec.kind === "response") {
        // Replied to: what showed under it is in Full response now; questions or a wait there, with the reply as the answer.
        const shown = item.shown;
        item.shown = null;
        if (shown && shown.kind !== "note") {
          const qa: Answered = { key: shown.key, pairs: answered(shown, spec.text) };
          const at = full.findIndex((e) => "role" in e && e.parts.some((part) => isTool(part) && part.toolCallId === shown.key));
          if (at >= 0) full[at] = qa;
          else full.push(qa);
        } else full.push(said(m, spec.text));
        if (item.state === "waiting") item.state = "queued";
      } else if (spec.action === "resume") {
        // Back to where it was: waiting on the user, if what it asked them is still unanswered; else in line (one it was
        // on when its reply ended too: the agent says when it's back on it).
        if (item.state === "paused" || item.state === "stopped" || item.state === "working") item.state = item.shown && item.shown.kind !== "note" ? "waiting" : "queued";
      } else if (!ended(item)) {
        item.state = spec.action === "pause" ? "paused" : "revoked";
        // Dropped: nothing about it waits on the user any more.
        if (spec.action === "revoke") item.shown = null;
      }
      continue;
    }
    for (const part of m.parts) {
      if (isTool(part)) {
        const name = toolName(part);
        const input = (part.input ?? {}) as { id?: unknown; status?: unknown; questions?: unknown; awaiting?: unknown };
        // The item it's about, by its number: what it says about one shows under it, and nothing else does. Said with
        // none in a reply to a message with no number, it's about that message.
        const item = typeof input.id === "number" ? byId.get(input.id) : (answering ?? undefined);
        if (name === "item_status") {
          if (!item || item.state === "revoked" || part.state === "input-streaming") continue;
          // Working on one the user paused doesn't take it out of their hands: only resuming it does. Finishing it does.
          if (input.status === "working" && item.state !== "paused") item.state = "working";
          else if (input.status === "done") item.state = "done";
          continue;
        }
        // Answered in its own card (asked in a chat, not a spec): the questions with their answers.
        const answers = name === "ask_user" && part.state === "output-available" ? (part.output as { answers?: unknown } | undefined)?.answers : undefined;
        if (answers && typeof answers === "object") {
          full.push({ key: part.toolCallId, pairs: Object.entries(answers).map(([asked, answer]) => ({ asked, answer: String(answer) })) });
          continue;
        }
        if (name === "tell_user" && item && item.state !== "revoked") {
          const text = toldText(part);
          if (!text) continue;
          // Shown, unless questions or a wait are: those are what they're to answer.
          if (item.shown?.kind !== "questions" && item.shown?.kind !== "waiting") item.shown = { kind: "note", key: part.toolCallId, text };
        } else if ((name === "ask_user" || name === "wait_for_user") && part.state !== "input-streaming") {
          // Questions asked in a chat, not a spec, wait for their answers in a card of their own, below the items: answering
          // them there answers the call itself, as the chat does.
          const pending = name === "ask_user" && typeof input.id !== "number" && part.state === "input-available";
          if (item && !ended(item)) {
            if (name === "ask_user" && Array.isArray(input.questions) && !pending) item.shown = { kind: "questions", key: part.toolCallId, questions: input.questions as Question[] };
            if (name === "wait_for_user" && typeof input.awaiting === "string") item.shown = { kind: "waiting", key: part.toolCallId, what: input.awaiting };
            // Paused, it stays so; its question waits for when it's resumed.
            if (item.state !== "paused") item.state = "waiting";
          }
        }
      }
      // What shows of it (not its steps' starts, say), so Full response never opens on nothing.
      if (isTool(part) || (part.type === "text" && part.text)) addPart(full, m.id, part);
    }
    // A reply to a message with no number: done with it, once it's read, unless it waits on the user.
    if (answering && answering.state !== "waiting") answering.state = "done";
  }
  // What shows under an item isn't in Full response too, until the user replies about it.
  const shown = new Set(items.flatMap((item) => (item.shown ? [item.shown.key] : [])));
  full = full.flatMap((e): Entry[] => {
    if (!("role" in e)) return [e];
    const parts = e.parts.filter((part) => !(isTool(part) && shown.has(part.toolCallId)));
    return parts.length > 0 ? [{ ...e, parts }] : [];
  });
  // Left working with no reply going: stopped.
  if (!replying) for (const item of items) if (item.state === "working") item.state = "stopped";
  return { items, full };
}
