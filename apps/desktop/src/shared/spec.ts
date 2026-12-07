import type { UIMessage } from "ai";

/**
 * What the user sends the agent is a call, the other way round from a tool call (the agent's, to
 * the app): a name and its input, which the agent's reply answers as a tool's result answers the
 * agent. Every message they send is numbered, in a spec or a chat (Legacy) alike: "[text 3] Add a
 * settings page", item 3's text: the item itself, if there's no item 3 yet; else more about it, a
 * reply to what the agent put to them about it or more for it to do (see specOf). And what they do
 * with one: dropping it, "[revoke 3]", and taking that back, "[unrevoke 3]"; marking it done (what the
 * agent told them about it seen), "[done 3]", and taking that back, "[undone 3]"; and going on once
 * stopped, "[keep going]". The chat is all there is: an item's state is read from the calls on it, and
 * the agent's tool calls about it. Earlier versions' are read as these: "[3] …", "[add to 3] …" and
 * "[response 3] …" as "[text 3] …"; and from before every message was numbered, a message with no
 * header (or "[question] …"), and a reply about the newest of those, "[response] …".
 */
export type UserCall =
  | { name: "text"; id: number; text: string }
  | { name: "revoke"; id: number }
  | { name: "unrevoke"; id: number }
  | { name: "done"; id: number }
  /** Not done after all: open again, for the agent to finish. */
  | { name: "undone"; id: number }
  /** Go on with the spec from where the agent was stopped. */
  | { name: "keep going" }
  /** No number: from before every message was numbered (or not the user's). */
  | { name: "message"; text: string }
  /** From before every message was numbered: a reply about the newest message with no number. */
  | { name: "reply"; text: string };

/** The call a user message is, as its text has it: one of a spec's, or a plain message. */
export function userCall(text: string): UserCall {
  const item = /^\[(?:text |add to |response )?(\d+)\](?: ([\s\S]*))?$/.exec(text);
  if (item) return { name: "text", id: Number(item[1]), text: item[2] ?? "" };
  const action = /^\[(revoke|unrevoke|done|undone) (\d+)\]$/.exec(text.trim());
  if (action) return { name: action[1] as "revoke" | "unrevoke" | "done" | "undone", id: Number(action[2]) };
  if (text.trim() === "[keep going]") return { name: "keep going" };
  const reply = /^\[response(?: "[^"]*")?\] ([\s\S]+)$/.exec(text);
  if (reply) return { name: "reply", text: reply[1] };
  const question = /^\[question\] ([\s\S]+)$/.exec(text);
  return { name: "message", text: question ? question[1] : text };
}

/** A user call as the chat has it, the text of its message: what `userCall` reads back. */
export function callText(call: UserCall): string {
  switch (call.name) {
    case "text":
      return `[text ${call.id}]${call.text ? ` ${call.text}` : ""}`;
    case "revoke":
    case "unrevoke":
    case "done":
    case "undone":
      return `[${call.name} ${call.id}]`;
    case "keep going":
      return "[keep going]";
    case "message":
      return call.text;
    case "reply":
      return `[response] ${call.text}`;
  }
}

/**
 * A call the agent's to act on: not one taking an item out of its hands (revoked, or done), nor a plain message (whose reply
 * the page asks for), nor taking a revoke back (only if what it brings back has work left: see specSent).
 */
export const forAgent = (call: UserCall): boolean => call.name !== "message" && call.name !== "revoke" && call.name !== "unrevoke" && call.name !== "done";

/** The numbers of the spec's items, in the chat's order: each the first text sent by it. */
export function itemIds(messages: { role: string; text: string }[]): number[] {
  const ids: number[] = [];
  for (const m of messages) {
    const call = m.role === "user" ? userCall(m.text) : null;
    if (call?.name === "text" && !ids.includes(call.id)) ids.push(call.id);
  }
  return ids;
}

/**
 * The message for what the user sent, in a spec or a chat: text as typed with a number ("[text 3] …", or as an earlier
 * version had it), about that item, or a new one by that number; revoking or marking done one of the items (it must be
 * there), [keep going], or a reply about the newest message with no number ("[response] …", from before every message
 * was numbered); else a new item, numbered after the last.
 */
export function sentText(typed: string, messages: { role: string; text: string }[]): string {
  const ids = itemIds(messages);
  const call = userCall(typed.trim());
  if (call.name === "keep going" || call.name === "reply") return callText(call);
  if (call.name === "revoke" || call.name === "unrevoke" || call.name === "done" || call.name === "undone") {
    if (!ids.includes(call.id)) throw new Error(`There's no item ${call.id}.`);
    return callText(call);
  }
  if (call.name === "text") return callText(call);
  return callText({ name: "text", id: Math.max(0, ...ids) + 1, text: call.text });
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
