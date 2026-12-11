import { awaiting } from "../shared/kanban";
import type { Thread, UserRequest } from "../shared/types";
import { requestLabel } from "../shared/waiting";

// What a chat's last reply said it waits on the user for: shared with the main process, which tells the team a task's status.
export { awaiting };

/** Something a chat waits on the user for, in a few words. */
export interface Waiting {
  threadId: string;
  title: string;
  what: string;
}

/** What `threads` wait on the user for: tool calls first (a reply is stopped on each), then replies that said what they wait for. */
export function waitingIn(threads: Thread[], requests: UserRequest[]): Waiting[] {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const waiting: Waiting[] = [];
  for (const request of requests) {
    const thread = byId.get(request.threadId);
    if (thread) waiting.push({ threadId: thread.id, title: thread.title, what: requestLabel(request) });
  }
  for (const thread of threads) {
    const what = thread.archivedAt ? null : awaiting(thread);
    if (what) waiting.push({ threadId: thread.id, title: thread.title, what });
  }
  return waiting;
}
