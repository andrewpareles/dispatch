import type { Tool, ToolSet } from "ai";
import { z } from "zod";
import { worktreeChanged } from "../status";
import type { Store } from "../store";
import { tool, type ToolContext } from "./context";
import { fileTools } from "./files";
import { historyTools } from "./history";
import { branchTools } from "./branches";
import { browserTools, terminalTools } from "./panels";
import { shellTools } from "./shell";
import { taskTools } from "./background";
import { startSubagentTask } from "../tasks";
import { testsPrompt, testTools } from "./tests";
import { userTools } from "./user";
import { webTools } from "./web";

export type { NativeTools, ToolContext } from "./context";

/**
 * Everything a reply can use; subagents get the same minus starting more subagents and asking
 * the user things. A chat without a folder has no files, commands or terminal.
 */
export function createTools(ctx: ToolContext, store: Store, { subagent = false } = {}): ToolSet {
  const { cwd } = ctx;
  const worktree = cwd === null ? null : { ...ctx, cwd };
  const tools = {
    ...(worktree && { ...fileTools(worktree, ctx.native), ...shellTools(worktree), ...terminalTools(worktree) }),
    ...taskTools(ctx),
    ...webTools(ctx),
    ...browserTools(ctx),
    ...historyTools(ctx, store),
  };
  return subagent
    ? tools
    : { ...tools, ...userTools(ctx), ...(ctx.branches && branchTools(ctx)), ...(ctx.tests && worktree && testTools(worktree.cwd)), agent: agentTool(ctx, store) };
}

/** What the system prompt says that's the chat's: its place, how it shows, its task, its instructions and its tests. */
export type PromptContext = Pick<ToolContext, "cwd" | "worktreeLabel" | "spec" | "branches" | "instructions" | "tests">;

export function systemPrompt(ctx: PromptContext, subagent = false): string {
  const lines = subagent
    ? ["You are a subagent doing one task for an agent. When you're done, reply with a concise report of what you found or changed; it's all the agent will see."]
    : [];
  if (ctx.cwd === null) {
    if (!subagent) lines.push("You are an assistant in Efficient Worktrees, a desktop app for chats with coding agents.");
    lines.push(
      "This chat has no folder, so you can't read or change files or run commands.",
      "Your tools search and read the web, open browser tabs the user sees, start subagents, and read the user's other chats in this app.",
    );
  } else {
    if (!subagent) lines.push("You are a coding agent in Efficient Worktrees, a desktop app where each chat works in its own git worktree.");
    lines.push(
      `You work in the git worktree at ${ctx.cwd} (${ctx.worktreeLabel}). Relative paths are inside it, and commands run there.`,
      "Your tools read and change files (images and PDFs too), run shell commands (with background tasks for long-running ones), search and read the web, use the terminal and open browser tabs the user sees, start subagents, and read the user's other chats in this app.",
      "Commands and file changes ask the user first. If they decline, don't try the same thing another way; ask what they want instead.",
      "When you suggest a shell command for the user to run themselves, put it alone in a ```bash block: the app gives single-line ones a button that runs them in their terminal.",
    );
  }
  if (!subagent) {
    if (ctx.cwd !== null) lines.push("When you mention a file, give its path from the worktree in backticks, with :line for a line (e.g. `src/app.ts:42`): the app links it to the file.");
    if (ctx.branches) {
      lines.push(
        "This chat is a task. For parts of it that can go on side by side, start_branch starts a branch off this one (commit first) with an agent working there, which the user sees under this task in the sidebar. Follow them with list_branches or wait_for_branches, and when they're done, merge their branches into this one.",
      );
    }
    if (ctx.spec) {
      lines.push(
        "The user works from a spec. Their messages are its items, numbered, and what they do with them:",
        "- [3] Add a settings page: item 3 (or a question: see answer_question)",
        "- [revoke 3]: drop item 3",
        "- [add to 3] With a dark mode: more of item 3, part of it from then on",
        "- [response 3] Use SQLite: their reply about item 3",
        "- [keep going]: they stopped you: go on from where you were",
        "Messages can come in while you work: you get them between your steps.",
        "They see the spec, with what these tools show under each item, by its number, and not your replies' text or your other tool calls:",
        "- item_status(3, working | done | irrelevant): working when you start on item 3 or go back to it (after [response 3], say); done as soon as it's finished, each time, before you go on to anything else: only then does it show as done. irrelevant: it no longer needs doing (what came after it replaced or undid it) or was never something to do. A [response 3] or [add to 3] opens it again",
        "- tell_user(3, text): only to raise very important follow-up information: a decision they'd want to know of, a problem, something only they can do. They reply to it ([response 3]): never a question. Briefly; a newer one replaces it",
        "- ask_user(3, questions): questions to pick answers to, which item 3 then waits on (no wait_for_user for them too); the answers come as [response 3]",
        "- wait_for_user(3, what, message): you can't go on with item 3 without them: message is what you need from them, in full, as they see nothing else; go on with the others",
        ...(ctx.cwd !== null ? ["- request_env_var(3, name, reason): a secret your commands need for item 3, like an API key"] : []),
        "- list_items(states?): the items, with where each stands, as they see them",
        "- answer_question(3, answer): item 3 is a question rather than something to do (how or why something is, what you'd suggest): it shows as one, your answer under it, the one place they read it. Their reply about it ([response 3]) you answer the same way, the new answer in the old one's place. A request put as a question (\"can you add X?\") is something to do",
        'From before every message was numbered: [question] … is a question (answer_question with no number answers the newest waiting), and [response] … or [response "its first words"] … a reply about one with no number.',
        "Work on the items in order, unless they say otherwise, and mark each done the moment it's finished, not once you've done them all.",
      );
    } else {
      lines.push(
        "The user's messages are numbered ([3] …; from before, [question] …): each is what they say to you, whether they ask you something or ask you to do something.",
        "When a choice is the user's to make, ask with ask_user; when you can't go on without them, end with wait_for_user.",
      );
    }
    lines.push("For work with several steps, keep a checklist with todo_write.");
  }
  lines.push("Be concise.");
  if (ctx.instructions) lines.push("", ctx.instructions);
  // Last, as it changes the most: the worktree's tests as they are.
  if (!subagent && ctx.tests) lines.push("", ...testsPrompt(ctx.tests));
  return lines.join("\n");
}

function agentTool(ctx: ToolContext, store: Store): Tool<{ description: string; prompt: string; run_in_background?: boolean }, { report: string } | { task: string; note: string }> {
  return tool({
    description:
      "Start a subagent for a self-contained piece of work: research across many files, a separate change, a review. It has your tools (but can't start subagents), works where you do, and returns only its final report. It can't see this chat, so give it a complete prompt. With run_in_background, it works on while you go on: task_output gives its report once it's done, and task_stop stops it.",
    inputSchema: z.object({
      description: z.string().describe("A few words, shown to the user"),
      prompt: z.string().describe("Everything the subagent needs to know"),
      run_in_background: z.boolean().optional(),
    }),
    execute: async ({ description, prompt, run_in_background }, { abortSignal }) => {
      if (run_in_background) {
        const task = startSubagentTask(description, ctx.threadId, (signal, said) => subagent(ctx, store, prompt, signal, said));
        return { task, note: "Working in the background. task_output gives its report once it's done; task_stop stops it." };
      }
      return { report: await subagent(ctx, store, prompt, abortSignal ?? ctx.signal) };
    },
  });
}

/**
 * A subagent's work, to its report. `signal` stops it, not the reply that started it, which one in
 * the background outlives: its tools' commands too. `said` hears what it says as it goes.
 */
async function subagent(ctx: ToolContext, store: Store, prompt: string, signal: AbortSignal, said?: (text: string) => void): Promise<string> {
  const { streamText, stepCountIs } = await import("ai");
  const own: ToolContext = { ...ctx, signal };
  const result = streamText({
    model: ctx.model,
    system: systemPrompt(own, true),
    prompt,
    tools: createTools(own, store, { subagent: true }),
    stopWhen: stepCountIs(30),
    onStepFinish: ({ toolCalls }) => {
      if (ctx.cwd && toolCalls.length > 0) worktreeChanged(ctx.cwd);
    },
    abortSignal: signal,
  });
  if (said) {
    let text = "";
    for await (const delta of result.textStream) said((text += delta));
  }
  return await result.text;
}
