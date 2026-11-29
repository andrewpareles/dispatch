import { z } from "zod";
import { redact } from "../envVars";
import { stopTask, taskOutput } from "../tasks";
import { tool, type ToolContext } from "./context";

/** Following and stopping what works on in the background: commands and subagents alike (see tasks.ts). */
export function taskTools(ctx: ToolContext) {
  const env = async () => (await ctx.env?.values()) ?? {};
  return {
    task_output: tool({
      description:
        "A background task's output so far (a command's), or its report (a subagent's, once it's done), and whether it's still working. wait_seconds first waits that long for it to finish.",
      inputSchema: z.object({ id: z.string().describe("e.g. task-1"), wait_seconds: z.number().int().min(0).max(600).optional() }),
      execute: async ({ id, wait_seconds = 0 }) => redact(await taskOutput(id, ctx.threadId, wait_seconds * 1000), await env()),
    }),

    task_stop: tool({
      description: "Stop a background task: a command and everything it started, or a subagent.",
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => redact(stopTask(id, ctx.threadId), await env()),
    }),
  };
}
