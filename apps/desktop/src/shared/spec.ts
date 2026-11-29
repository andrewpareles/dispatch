import type { UIMessage } from "ai";

/**
 * Spec mode is a chat whose user messages are a spec's items and what's done with them, each
 * numbered: "[3] Add a settings page", "[pause 3]", "[resume 3]", "[revoke 3]", more for one,
 * "[add to 3] With a dark mode", and replies to one, "[response 3] Use SQLite" ("[response] …"
 * for an item from before they were numbered). The chat is all there is: an item's state is read
 * from it.
 */
export type SpecAction = "pause" | "resume" | "revoke";

export type SpecMessage =
  | { kind: "item"; id: number; text: string }
  | { kind: "action"; id: number; action: SpecAction }
  /** More of item `id`'s words. */
  | { kind: "add"; id: number; text: string }
  /** `id` null: about an item with no number, one written before they were numbered. */
  | { kind: "response"; id: number | null; text: string };

/** What a user message is in spec mode; null for one written outside it. */
export function parseSpec(text: string): SpecMessage | null {
  const item = /^\[(\d+)\](?: ([\s\S]*))?$/.exec(text);
  if (item) return { kind: "item", id: Number(item[1]), text: item[2] ?? "" };
  const action = /^\[(pause|resume|revoke) (\d+)\]$/.exec(text.trim());
  if (action) return { kind: "action", id: Number(action[2]), action: action[1] as SpecAction };
  const add = /^\[add to (\d+)\] ([\s\S]+)$/.exec(text);
  if (add) return { kind: "add", id: Number(add[1]), text: add[2] };
  const response = /^\[response(?: (\d+))?\] ([\s\S]+)$/.exec(text);
  if (response) return { kind: "response", id: response[1] === undefined ? null : Number(response[1]), text: response[2] };
  return null;
}

/** The numbers of the spec's items, in the chat's order. */
export function itemIds(messages: { role: string; text: string }[]): number[] {
  return messages.flatMap((m) => {
    const spec = m.role === "user" ? parseSpec(m.text) : null;
    return spec?.kind === "item" ? [spec.id] : [];
  });
}

/**
 * The message for what the user typed in spec mode: an action or a reply to one of the items as
 * typed (it must be there), or else a new item, numbered after the last.
 */
export function specText(typed: string, messages: { role: string; text: string }[]): string {
  const ids = itemIds(messages);
  const spec = parseSpec(typed.trim());
  if (spec && spec.kind !== "item") {
    if (spec.id !== null && !ids.includes(spec.id)) throw new Error(`There's no item ${spec.id}.`);
    return typed.trim();
  }
  const text = typed.trim();
  return `[${Math.max(0, ...ids) + 1}]${text ? ` ${text}` : ""}`;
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
