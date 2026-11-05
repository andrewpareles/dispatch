import type { Tool, ToolSet } from "ai";
import { z } from "zod";
import type { Store } from "../store";
import { tool, type ToolContext } from "./context";
import { fileTools } from "./files";
import { historyTools } from "./history";
import { browserTools, terminalTools } from "./panels";
import { shellTools } from "./shell";

export type { ToolContext } from "./context";

/** Everything a reply can use; subagents get the same minus starting more subagents. */
export function createTools(ctx: ToolContext, store: Store, { subagent = false } = {}): ToolSet {
  const tools = {
    ...fileTools(ctx),
    ...shellTools(ctx),
    ...terminalTools(ctx),
    ...browserTools(ctx),
    ...historyTools(ctx, store),
  };
  return subagent ? tools : { ...tools, agent: agentTool(ctx, store) };
}

export function systemPrompt(ctx: ToolContext, subagent = false): string {
  return [
    subagent
      ? "You are a subagent doing one task for a coding agent. When you're done, reply with a concise report of what you found or changed; it's all the agent will see."
      : "You are a coding agent in Efficient Worktrees, a desktop app where each chat works in its own git worktree.",
    `You work in the git worktree at ${ctx.cwd} (${ctx.worktreeLabel}). Relative paths are inside it, and commands run there.`,
    "Your tools read and change files, run shell commands (with background tasks for long-running ones), use the terminal and browser panels the user sees, start subagents, and read the user's other chats in this app.",
    "Commands and file changes ask the user first. If they decline, don't try the same thing another way; ask what they want instead.",
    "When you suggest a shell command for the user to run themselves, put it alone in a ```bash block: the app gives single-line ones a button that runs them in their terminal.",
    "Be concise.",
  ].join("\n");
}

function agentTool(ctx: ToolContext, store: Store): Tool<{ description: string; prompt: string }, { report: string }> {
  return tool({
    description:
      "Start a subagent for a self-contained piece of work: research across many files, a separate change, a review. It has your tools (but can't start subagents), works in the same worktree, and returns only its final report. It can't see this chat, so give it a complete prompt.",
    inputSchema: z.object({
      description: z.string().describe("A few words, shown to the user"),
      prompt: z.string().describe("Everything the subagent needs to know"),
    }),
    execute: async ({ prompt }, { abortSignal }) => {
      const { streamText, stepCountIs } = await import("ai");
      const result = streamText({
        model: ctx.model,
        system: systemPrompt(ctx, true),
        prompt,
        tools: createTools(ctx, store, { subagent: true }),
        stopWhen: stepCountIs(30),
        abortSignal: abortSignal ?? ctx.signal,
      });
      return { report: await result.text };
    },
  });
}
