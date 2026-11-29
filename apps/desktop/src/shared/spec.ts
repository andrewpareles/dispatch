import type { UIMessage } from "ai";

/**
 * What the user sends the agent is a call, the other way round from a tool call (the agent's, to
 * the app): a name and its input, which the agent's reply answers as a tool's result answers the
 * agent. A plain message is a "message" call. In spec mode, each is one of a spec's, as the chat
 * has it, numbered: an item, "[3] Add a settings page"; "[pause 3]", "[resume 3]", "[revoke 3]";
 * more for one, "[add to 3] With a dark mode"; and a reply about one, "[response 3] Use SQLite"
 * ("[response] …" for an item from before they were numbered); and a question, not something to
 * do, "[question] How does sign-in work?", which the agent makes of an item it finds is one when
 * it answers it. In a chat (Legacy), every message is a question. The chat is all there is: an
 * item's state is read from the calls on it, and the agent's tool calls about it. A "message" is
 * one from before messages had a header, or not the user's (a task's to its branch, say).
 */
export type UserCall =
  | { name: "message"; text: string }
  | { name: "item"; id: number; text: string }
  | { name: "pause" | "resume" | "revoke"; id: number }
  /** More of item `id`'s words. */
  | { name: "add"; id: number; text: string }
  /** `id` null: about an item with no number, one written before they were numbered. */
  | { name: "response"; id: number | null; text: string }
  /** Not an item of the spec: answered under it. */
  | { name: "question"; text: string };

/** Pausing, resuming or revoking an item. */
export type ItemCall = Extract<UserCall, { name: "pause" | "resume" | "revoke" }>;

/** The call a user message is, as its text has it: one of a spec's, or a plain message. */
export function userCall(text: string): UserCall {
  const item = /^\[(\d+)\](?: ([\s\S]*))?$/.exec(text);
  if (item) return { name: "item", id: Number(item[1]), text: item[2] ?? "" };
  const onItem = /^\[(pause|resume|revoke) (\d+)\]$/.exec(text.trim());
  if (onItem) return { name: onItem[1] as ItemCall["name"], id: Number(onItem[2]) };
  const add = /^\[add to (\d+)\] ([\s\S]+)$/.exec(text);
  if (add) return { name: "add", id: Number(add[1]), text: add[2] };
  const response = /^\[response(?: (\d+))?\] ([\s\S]+)$/.exec(text);
  if (response) return { name: "response", id: response[1] === undefined ? null : Number(response[1]), text: response[2] };
  const question = /^\[question\] ([\s\S]+)$/.exec(text);
  if (question) return { name: "question", text: question[1] };
  return { name: "message", text };
}

/** A user call as the chat has it, the text of its message: what `userCall` reads back. */
export function callText(call: UserCall): string {
  switch (call.name) {
    case "message":
      return call.text;
    case "item":
      return `[${call.id}]${call.text ? ` ${call.text}` : ""}`;
    case "add":
      return `[add to ${call.id}] ${call.text}`;
    case "response":
      return call.id === null ? `[response] ${call.text}` : `[response ${call.id}] ${call.text}`;
    case "question":
      return `[question] ${call.text}`;
    default:
      return `[${call.name} ${call.id}]`;
  }
}

/** Taking an item out of the agent's hands: pausing or revoking it. */
export const stopsItem = (call: UserCall): call is ItemCall & { name: "pause" | "revoke" } => call.name === "pause" || call.name === "revoke";

/** The numbers of the spec's items, in the chat's order. */
export function itemIds(messages: { role: string; text: string }[]): number[] {
  return messages.flatMap((m) => {
    const call = m.role === "user" ? userCall(m.text) : null;
    return call?.name === "item" ? [call.id] : [];
  });
}

/** The message for what the user typed in a chat (Legacy): a question, unless typed as a call (or files alone, with no words). */
export function chatText(typed: string): string {
  const text = typed.trim();
  return text && userCall(text).name === "message" ? callText({ name: "question", text }) : typed;
}

/**
 * The message for what the user typed in spec mode: a call on one of the items as typed (it must
 * be there), or else a new item, numbered after the last.
 */
export function specText(typed: string, messages: { role: string; text: string }[]): string {
  const ids = itemIds(messages);
  const call = userCall(typed.trim());
  if (call.name === "question") return typed.trim();
  if (call.name !== "message" && call.name !== "item") {
    if (call.id !== null && !ids.includes(call.id)) throw new Error(`There's no item ${call.id}.`);
    return typed.trim();
  }
  return callText({ name: "item", id: Math.max(0, ...ids) + 1, text: typed.trim() });
}

type Parts = UIMessage["parts"];

/**
 * A reply in the order it went, with the user messages saved while it ran (`arrived`): those it
 * took in between its steps (the parts it has for them say where) split it there; the rest come
 * after it.
 */
export function weave<M extends { id: string }>(arrived: M[], parts: Parts): ({ user: M } | { parts: Parts })[] {
  const waiting = new Map(arrived.map((m) => [m.id, m]));
  const out: ({ user: M } | { parts: Parts })[] = [];
  let run: Parts = [];
  for (const part of parts) {
    const user = part.type === "steering-message" ? waiting.get(part.id) : undefined;
    if (!user) {
      if (part.type !== "steering-message") run.push(part);
      continue;
    }
    if (run.length > 0) out.push({ parts: run });
    run = [];
    out.push({ user });
    waiting.delete(user.id);
  }
  if (run.length > 0) out.push({ parts: run });
  return [...out, ...[...waiting.values()].map((user) => ({ user }))];
}
