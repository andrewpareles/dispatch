import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";
import { userCall, weave } from "./spec";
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
 * - done: the agent said so (item_status), and the user hasn't replied about it or added to it since
 * - irrelevant: the agent said it no longer needs doing (item_status), as done is, until the user replies about it or adds to it
 * - revoked: the user dropped it
 */
export type ItemState = "queued" | "working" | "waiting" | "paused" | "stopped" | "done" | "irrelevant" | "revoked";

/** What the agent put to the user about an item: something it told them, questions, what it waits on them for, or (a question's) its answer. */
export type Shown =
  | { kind: "note"; key: string; text: string }
  | { kind: "answer"; key: string; text: string }
  | { kind: "questions"; key: string; questions: Question[] }
  /** `what`: in a few words; `message`: in full, what to answer or do (none from before a wait had one). */
  | { kind: "waiting"; key: string; what: string; message?: string };

/** An item as the spec shows it, read from the chat. */
export interface Item {
  key: string;
  /** Its number; null for a message written outside spec mode, or a question. */
  id: number | null;
  /** A question ("[question] …", or a message with no header, from before they had one), not something to do: answered (done) once it's replied to, or its answer's under it. */
  question?: true;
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

/** What an item's line shows of its state: done, irrelevant, paused or revoked as such; the rest as being worked on while a reply's going, and as nothing while none is. */
export function shownState(state: ItemState, replying: boolean): "done" | "irrelevant" | "paused" | "revoked" | "working" | null {
  if (state === "done" || state === "irrelevant" || state === "paused" || state === "revoked") return state;
  return replying ? "working" : null;
}

/** Not to be worked on: done, no longer needed, or dropped. */
export const ended = (item: Item) => item.state === "done" || item.state === "irrelevant" || item.state === "revoked";

/** Work left for the agent: not done, dropped, paused, or waiting on the user. */
export const open = (item: Item) => item.state === "queued" || item.state === "working" || item.state === "stopped";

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
 * The spec's items, from the chat: each "[n] …" message one, and what's become of it, from what
 * the user did with it ("[pause n]", "[resume n]", "[revoke n]", "[add to n] …", "[response n] …")
 * and what the agent's tools said about it by its number (item_status, tell_user, ask_user,
 * wait_for_user). `replying`: whether a reply's going, which an item it said it's on is still being
 * worked on in. `notesDone`: what the agent told the user (tell_user's calls) that they marked as done, which no longer shows.
 */
export function specOf(log: UIMessage[], replying: boolean, notesDone: readonly string[] = []): Item[] {
  const items: Item[] = [];
  const byId = new Map<number, Item>();
  // The newest item with no number: what "[response] …" is about. And while the agent replies to it, that one.
  let unnumbered: Item | null = null;
  let answering: Item | null = null;
  for (const m of log) {
    if (m.role === "user") {
      const text = textOf(m);
      const call = userCall(text);
      if (call.name === "message" || call.name === "question") {
        // Written outside spec mode (a chat's, a question), or a question in it: the replies after it are to it. The chat went
        // on past those before it: none waits on the user any more.
        for (const item of items) {
          if (item.id !== null || item.state !== "waiting") continue;
          item.state = "done";
          if (item.shown?.kind !== "note") item.shown = null;
        }
        // An earlier version going on with an item: that item.
        const resumed = call.name === "message" && text.startsWith(RESUMED) ? items.filter((i) => i.id === null && i.text === text.slice(RESUMED.length)).at(-1) : undefined;
        if (resumed) {
          resumed.state = "stopped";
          resumed.shown = null;
        } else items.push({ key: m.id, id: null, text: call.text, state: "stopped", shown: null, question: true });
        answering = unnumbered = resumed ?? (items.at(-1) as Item);
        continue;
      }
      answering = null;
      if (call.name === "item") {
        const item: Item = { key: m.id, id: call.id, text: call.text, state: "queued", shown: null };
        items.push(item);
        byId.set(call.id, item);
        continue;
      }
      const item = call.id === null ? unnumbered : byId.get(call.id);
      if (!item) continue;
      if (call.name === "add") {
        // More of its words, after a blank line; and more to do, though it was done (or no longer needed).
        item.text += `\n\n${call.text}`;
        if (item.state === "done" || item.state === "irrelevant") item.state = "queued";
        continue;
      }
      if (call.name === "response") {
        // Replied to: what showed under it is answered, or seen.
        item.shown = null;
        // Back in line, though it was done: there's more to it now. Done again once the agent says so (one with no number,
        // once the reply after this is read, as for the message itself).
        if (item.state === "waiting" || item.state === "done" || item.state === "irrelevant") item.state = "queued";
        if (call.id === null) answering = item;
      } else if (call.name === "resume") {
        // Back to where it was: waiting on the user, if what it asked them is still unanswered; else in line (one it was
        // on when its reply ended too: the agent says when it's back on it).
        if (item.state === "paused" || item.state === "stopped" || item.state === "working") item.state = item.shown && item.shown.kind !== "note" ? "waiting" : "queued";
      } else if (!ended(item)) {
        item.state = call.name === "pause" ? "paused" : "revoked";
        // Dropped: nothing about it waits on the user any more.
        if (call.name === "revoke") item.shown = null;
      }
      continue;
    }
    for (const part of m.parts) {
      if (isTool(part)) {
        const name = toolName(part);
        const input = (part.input ?? {}) as { id?: unknown; status?: unknown; questions?: unknown; awaiting?: unknown; message?: unknown; item?: unknown; answer?: unknown };
        if (name === "answer_question") {
          const answer = typeof input.answer === "string" && input.answer.trim() ? input.answer : null;
          if (!answer || part.state === "input-streaming" || part.state === "output-error") continue;
          // The one it answered, by its message (the call's result); or, as it's being made a question, the item by its
          // number, or with none, the newest unanswered question.
          const asked = part.state === "output-available" ? (part.output as { question?: unknown } | undefined)?.question : undefined;
          const question =
            typeof asked === "string"
              ? items.find((i) => i.key === asked)
              : typeof input.item === "number"
                ? byId.get(input.item)
                : [...items].reverse().find((i) => i.question && !i.shown);
          if (!question) continue;
          question.question = true;
          question.id = null;
          question.state = "done";
          question.shown = { kind: "answer", key: part.toolCallId, text: answer };
          continue;
        }
        // The item it's about, by its number: what it says about one shows under it, and nothing else does. Said with
        // none in a reply to a message with no number, it's about that message.
        const item = typeof input.id === "number" ? byId.get(input.id) : (answering ?? undefined);
        if (name === "item_status") {
          if (!item || item.state === "revoked" || part.state === "input-streaming") continue;
          // Working on one the user paused doesn't take it out of their hands: only resuming it does. Finishing it does.
          if (input.status === "working" && item.state !== "paused") item.state = "working";
          else if (input.status === "done" || input.status === "irrelevant") item.state = input.status;
          continue;
        }
        // Answered in its own card (asked in a chat, not a spec): nothing waits on the user for it.
        const answers = name === "ask_user" && part.state === "output-available" ? (part.output as { answers?: unknown } | undefined)?.answers : undefined;
        if (answers && typeof answers === "object") continue;
        if (name === "tell_user" && item && item.state !== "revoked") {
          const text = toldText(part);
          if (!text) continue;
          // Shown, unless questions or a wait are: those are what they're to answer. Marked as done, it's not, nor what it replaced.
          if (item.shown?.kind !== "questions" && item.shown?.kind !== "waiting") item.shown = notesDone.includes(part.toolCallId) ? null : { kind: "note", key: part.toolCallId, text };
        } else if ((name === "ask_user" || name === "wait_for_user") && part.state !== "input-streaming") {
          // Questions asked in a chat, not a spec, wait for their answers in a card of their own, below the items: answering
          // them there answers the call itself, as the chat does.
          const pending = name === "ask_user" && typeof input.id !== "number" && part.state === "input-available";
          if (item && !ended(item)) {
            if (name === "ask_user" && Array.isArray(input.questions) && !pending) item.shown = { kind: "questions", key: part.toolCallId, questions: input.questions as Question[] };
            if (name === "wait_for_user" && typeof input.awaiting === "string") {
              const message = typeof input.message === "string" && input.message.trim() ? input.message : undefined;
              item.shown = { kind: "waiting", key: part.toolCallId, what: input.awaiting, ...(message && { message }) };
            }
            // Paused, it stays so; its question waits for when it's resumed.
            if (item.state !== "paused") item.state = "waiting";
          }
        }
      }
    }
    // A reply to a message with no number: done with it, once it's read, unless it waits on the user.
    if (answering && answering.state !== "waiting") answering.state = "done";
  }
  // Left working with no reply going: stopped.
  if (!replying) for (const item of items) if (item.state === "working") item.state = "stopped";
  return items;
}
