import { itemIds } from "./spec";
import { savedLog, specOf, type Followup, type Item } from "./specState";
import type { MergeState, Thread, UserRequest } from "./types";
import { requestLabel } from "./waiting";

/**
 * Where a task is on its project's Kanban (docs/design.md, The Kanban), as the window groups it and as it's shared with
 * the team (the `tasks.status` the cloud keeps): worked out from its chats and its pull request, never set by hand.
 */
export type TaskStatus = "needs_you" | "working" | "ready" | "in_pr" | "unassigned" | "done";

/** What the chat's last reply said it waits on the user for, until they reply (the agent's ask_user_text tool, as an earlier version named it too). */
export function awaiting(thread: Thread): string | null {
  const last = thread.messages.at(-1);
  if (last?.role !== "assistant") return null;
  for (const part of [...(last.parts ?? [])].reverse()) {
    if ((part.type === "tool-ask_user_text" || part.type === "tool-wait_for_user") && "state" in part && part.state === "output-available") {
      const what = (part.input as { awaiting?: unknown } | undefined)?.awaiting;
      return typeof what === "string" && what.trim() ? what.trim() : null;
    }
  }
  return null;
}

/** A chat's spec's items, read from it, if it has numbered ones (a spec's); else null. `replying`: whether a reply's going. */
export function specItems(thread: Thread, replying: boolean): Item[] | null {
  if (itemIds(thread.messages).length === 0) return null;
  return specOf(savedLog(thread.messages), replying);
}

/** What a spec's item waits on the user for, in a few words, as a notification says it: what it asked, or a note or picture to see. */
function followupLabel(followup: Followup): string | null {
  if (followup.kind === "ask") return followup.what;
  if (followup.kind === "options") return requestLabel({ kind: "questions", questions: followup.questions });
  if (followup.kind === "note") return "Read a note";
  if (followup.kind === "visual") return "Look at a picture";
  return null;
}

/**
 * What a chat waits on the user for, in a few words, as its notification says it (a Kanban row's why): a request (Allow a
 * command, Answer a question…), else what its reply waits on (its agent's own words), else its spec's first item waiting.
 */
export function waitingFor(thread: Thread, { requests, replying }: { requests: UserRequest[]; replying: boolean }): string | null {
  const request = requests.find((r) => r.threadId === thread.id);
  if (request) return requestLabel(request);
  const what = thread.archivedAt ? null : awaiting(thread);
  if (what) return what;
  for (const item of specItems(thread, replying) ?? []) {
    if (item.state === "revoked") continue;
    for (const followup of item.awaiting) {
      const label = followupLabel(followup);
      if (label) return label;
    }
  }
  return null;
}

/** Something in a spec waits on the user (its item's orange dot): what its agent told them, asked them, or needs from them. */
export const specWaits = (items: Item[] | null): boolean => !!items?.some((item) => item.state !== "revoked" && item.awaiting.length > 0);

/**
 * A task's status, from all its chats (its first one first): Unassigned until it's started; then Needs you while any
 * waits on the user (its spec's orange dot too), Working while any replies or has subagents at work, else Done once its
 * pull request's merged, In PR while one's open, and Ready.
 */
export function taskStatus(
  chats: Thread[],
  { replying, requests, subagents, merge }: { replying: ReadonlySet<string>; requests: UserRequest[]; subagents: Record<string, number>; merge?: MergeState },
): TaskStatus {
  if (chats[0]?.unassigned) return "unassigned";
  if (chats.some((t) => requests.some((r) => r.threadId === t.id) || (!t.archivedAt && awaiting(t) !== null) || specWaits(specItems(t, replying.has(t.id))))) return "needs_you";
  if (chats.some((t) => replying.has(t.id) || (subagents[t.id] ?? 0) > 0)) return "working";
  return merge === "merged" ? "done" : merge === "pr-open" ? "in_pr" : "ready";
}
