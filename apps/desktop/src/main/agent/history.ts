import { z } from "zod";
import type { Store } from "../store";
import { clip } from "../tasks";
import { tool, type ToolContext } from "./context";

/** The user's other chats in the app, e.g. for a merge that needs to know why each branch changed what it did. */
export function historyTools(ctx: ToolContext, store: Store) {
  return {
    list_chats: tool({
      description:
        "The user's other chats in this app, in all projects, most recent first: id, title, project, worktree (branch) and how many messages. query matches titles, projects and worktrees.",
      inputSchema: z.object({ query: z.string().optional() }),
      execute: async ({ query }) => {
        const [projects, threads] = await Promise.all([store.projects(), store.threads()]);
        const names = new Map(projects.map((p) => [p.id, p.name]));
        const q = query?.toLowerCase();
        const chats = threads
          .filter((t) => t.id !== ctx.threadId)
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((t) => ({
            id: t.id,
            title: t.title,
            project: (t.projectId && names.get(t.projectId)) ?? "",
            worktree: t.worktreeLabel,
            worktreePath: t.worktreePath,
            messages: t.messages.length,
            lastActive: new Date(t.updatedAt).toISOString(),
            archived: t.archivedAt !== undefined,
          }))
          .filter((c) => !q || [c.title, c.project, c.worktree].some((s) => s.toLowerCase().includes(q)));
        return { count: chats.length, chats: chats.slice(0, 100) };
      },
    }),

    read_chat: tool({
      description: "The messages of one of the user's chats, by its id from list_chats.",
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const thread = await store.thread(id);
        if (!thread) throw new Error("There's no chat with that id.");
        const transcript = thread.messages.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`).join("\n\n");
        return { title: thread.title, worktree: thread.worktreeLabel, transcript: clip(transcript, 40_000) };
      },
    }),
  };
}
