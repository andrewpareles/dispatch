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

/**
 * A task's status, from all its chats (its first one first): Unassigned until it's started; then Needs you while any
 * waits on the user, Working while any replies or has subagents at work, else Done once its pull request's merged, In PR
 * while one's open, and Ready.
 */
export function taskStatus(
  chats: Thread[],
  { replying, requests, subagents, merge }: { replying: ReadonlySet<string>; requests: UserRequest[]; subagents: Record<string, number>; merge?: MergeState },
): TaskStatus {
  if (chats[0]?.unassigned) return "unassigned";
  if (chats.some((t) => requests.some((r) => r.threadId === t.id) || (!t.archivedAt && awaiting(t) !== null))) return "needs_you";
  if (chats.some((t) => replying.has(t.id) || (subagents[t.id] ?? 0) > 0)) return "working";
  return merge === "merged" ? "done" : merge === "pr-open" ? "in_pr" : "ready";
}
