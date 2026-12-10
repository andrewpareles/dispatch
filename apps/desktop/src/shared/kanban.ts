import { itemIds } from "./spec";
import { ended, interrupted, savedLog, specOf, type Item } from "./specState";
import type { MergeState, Thread, UserRequest } from "./types";

/**
 * Where a task is on its project's Kanban (docs/design.md, The Kanban), as the window groups it and as it's shared with
 * the org (the `tasks.status` the cloud keeps): worked out from its chats and its pull request, never set by hand.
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

/** Something in a spec waits on the user (its item's orange dot): what its agent told them, asked them, or needs from them. */
export const specWaits = (items: Item[] | null): boolean => !!items?.some((item) => item.state !== "revoked" && item.awaiting.length > 0);

/**
 * A chat's state, as its task's Kanban row shows it (docs/design.md, Task row): waiting on the user (a request, what its last
 * reply waits on, or its spec's orange dot), unread, replying (or its subagents at work), else done (its spec's items all
 * done or dropped; without a spec, its last reply ended as its agent ended it) or stopped (not: stopped, failed, out of
 * steps, or never replied to). Not begun: none. `unread`: whether it has a reply the user hasn't seen.
 */
export type ChatState = "waiting" | "unread" | "replying" | "done" | "stopped";
export function chatState(
  thread: Thread,
  { replying, requests, subagents, unread }: { replying: ReadonlySet<string>; requests: UserRequest[]; subagents: Record<string, number>; unread: boolean },
): ChatState | null {
  if (thread.messages.length === 0) return null;
  const busy = replying.has(thread.id) || (subagents[thread.id] ?? 0) > 0;
  const items = specItems(thread, busy);
  if (requests.some((r) => r.threadId === thread.id) || (!thread.archivedAt && awaiting(thread) !== null) || specWaits(items)) return "waiting";
  if (unread) return "unread";
  if (busy) return "replying";
  if (items && items.length > 0) return items.every(ended) ? "done" : "stopped";
  return interrupted(thread.messages) ? "stopped" : "done";
}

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
