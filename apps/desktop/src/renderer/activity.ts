import type { Thread } from "../shared/types";

/** A chat's state on its tab and in the sidebar: a reply in progress (orange) or one not seen yet (blue). */
export type Activity = "replying" | "unread";

/** The newest message is a reply that came after the user last had the chat open. */
export function isUnread(thread: Thread): boolean {
  const last = thread.messages.at(-1);
  return last?.role === "assistant" && last.createdAt > (thread.readAt ?? 0);
}

/** The open chat is never unread: its replies are being seen. */
export function chatActivity(thread: Thread, replying: ReadonlySet<string>, openId: string | null): Activity | null {
  if (replying.has(thread.id)) return "replying";
  return thread.id !== openId && isUnread(thread) ? "unread" : null;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a worktree's or project's chats add up to; in progress shows over unread. */
export function rollUp(
  threads: Thread[],
  replying: ReadonlySet<string>,
  openId: string | null,
): { activity: Activity; label: string } | null {
  let busy = 0;
  let unread = 0;
  for (const thread of threads) {
    const activity = chatActivity(thread, replying, openId);
    if (activity === "replying") busy++;
    else if (activity === "unread") unread++;
  }
  if (busy + unread === 0) return null;
  const parts = [];
  if (busy) parts.push(count(busy, "chat in progress", "chats in progress"));
  if (unread) parts.push(count(unread, "unread chat", "unread chats"));
  return { activity: busy ? "replying" : "unread", label: parts.join(", ") };
}
