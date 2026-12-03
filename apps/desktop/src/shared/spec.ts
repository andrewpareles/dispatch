import type { UIMessage } from "ai";

/**
 * What the user sends the agent is a call, the other way round from a tool call (the agent's, to
 * the app): a name and its input, which the agent's reply answers as a tool's result answers the
 * agent. Every message they send is numbered, in a spec or a chat (Legacy) alike: "[3] Add a
 * settings page", an item, or a question, which the agent answers as one (answer_question); and
 * what they do with one: dropping it, "[revoke 3]"; more for it, "[add to 3] With a dark mode"; a
 * reply about it, "[response 3] Use SQLite"; and going on once stopped, "[keep going]". The chat is
 * all there is: an item's state is read from the calls on it, and the agent's tool calls about it.
 * From before every message was numbered: a question, "[question] How does sign-in work?"; a reply
 * about one with no number, "[response] …", or by its first words, "[response "How does sign-in
 * work?"] …"; and a "message", with no header at all (or not the user's).
 */
export type UserCall =
  | { name: "message"; text: string }
  | { name: "item"; id: number; text: string }
  | { name: "revoke"; id: number }
  /** More of item `id`'s words. */
  | { name: "add"; id: number; text: string }
  /** `id` null: about an item with no number, one written before they were numbered; or a question, by its words (`about`, as `quoteOf` has them). */
  | { name: "response"; id: number | null; text: string; about?: string }
  /** From before every message was numbered: a question, answered under it. */
  | { name: "question"; text: string }
  /** Go on with the spec from where the agent was stopped. */
  | { name: "keep going" };

/** The call a user message is, as its text has it: one of a spec's, or a plain message. */
export function userCall(text: string): UserCall {
  const item = /^\[(\d+)\](?: ([\s\S]*))?$/.exec(text);
  if (item) return { name: "item", id: Number(item[1]), text: item[2] ?? "" };
  const revoke = /^\[revoke (\d+)\]$/.exec(text.trim());
  if (revoke) return { name: "revoke", id: Number(revoke[1]) };
  if (text.trim() === "[keep going]") return { name: "keep going" };
  const add = /^\[add to (\d+)\] ([\s\S]+)$/.exec(text);
  if (add) return { name: "add", id: Number(add[1]), text: add[2] };
  const about = /^\[response "([^"]*)"\] ([\s\S]+)$/.exec(text);
  if (about) return { name: "response", id: null, about: about[1], text: about[2] };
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
      if (call.about !== undefined) return `[response "${call.about}"] ${call.text}`;
      return call.id === null ? `[response] ${call.text}` : `[response ${call.id}] ${call.text}`;
    case "question":
      return `[question] ${call.text}`;
    case "revoke":
      return `[revoke ${call.id}]`;
    case "keep going":
      return "[keep going]";
  }
}

/** A question as a reply about it names it: its first line, its quotes made single, cut short at 60 characters. */
export function quoteOf(text: string): string {
  const line = text.trim().split("\n")[0].trim().replace(/"/g, "'");
  return line.length > 60 ? `${line.slice(0, 60).trimEnd()}…` : line;
}

/** Taking an item out of the agent's hands: revoking it. */
export const stopsItem = (call: UserCall): call is Extract<UserCall, { name: "revoke" }> => call.name === "revoke";

/** The numbers of the spec's items, in the chat's order. */
export function itemIds(messages: { role: string; text: string }[]): number[] {
  return messages.flatMap((m) => {
    const call = m.role === "user" ? userCall(m.text) : null;
    return call?.name === "item" ? [call.id] : [];
  });
}

/**
 * The message for what the user sent, in a spec or a chat: an action on one of the items as typed (it must be there), or
 * [keep going]; else a new item, numbered after the last (one headed as an item already keeps its number, if it's free).
 */
export function sentText(typed: string, messages: { role: string; text: string }[]): string {
  const ids = itemIds(messages);
  const call = userCall(typed.trim());
  if (call.name === "keep going") return typed.trim();
  if (call.name === "item" && !ids.includes(call.id)) return typed.trim();
  if (call.name === "response" || call.name === "add" || call.name === "revoke") {
    if (call.id !== null && !ids.includes(call.id)) throw new Error(`There's no item ${call.id}.`);
    return typed.trim();
  }
  return callText({ name: "item", id: Math.max(0, ...ids) + 1, text: call.name === "question" || call.name === "item" ? call.text : typed.trim() });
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
