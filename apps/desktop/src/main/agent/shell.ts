import path from "node:path";
import { z } from "zod";
import { redact } from "../envVars";
import { userShell } from "../shellEnv";
import { run, startTask, stopTask, taskOutput } from "../tasks";
import { approve, tool, type WorktreeContext } from "./context";

/** Shell commands, run to completion or in the background, with the project's environment variables. */
export function shellTools(ctx: WorktreeContext) {
  const env = async () => (await ctx.env?.values()) ?? {};
  return {
    bash: tool({
      description:
        "Run a shell command in the worktree and return its output and exit code. For commands that keep running (dev servers, watchers, long test runs) set run_in_background and check on them with task_output. Read, write and search files with the file tools, not cat, sed, echo or heredocs. The user is asked first.",
      inputSchema: z.object({
        command: z.string().describe(`Run by ${path.basename(userShell)}`),
        timeout_seconds: z.number().int().min(1).max(600).optional().describe("Default 120"),
        run_in_background: z.boolean().optional(),
      }),
      execute: async ({ command, timeout_seconds = 120, run_in_background }, { toolCallId }) => {
        await approve(ctx, toolCallId, "bash", command);
        const vars = await env();
        if (run_in_background) {
          const task = await startTask(command, ctx.cwd, ctx.threadId, vars);
          return { task, note: "Running in the background. task_output shows its output; task_stop stops it." };
        }
        return redact(await run(command, ctx.cwd, timeout_seconds * 1000, ctx.signal, vars), vars);
      },
    }),

    task_output: tool({
      description: "A background task's output so far and whether it's still running. wait_seconds first waits that long for it to finish.",
      inputSchema: z.object({ id: z.string().describe("e.g. task-1"), wait_seconds: z.number().int().min(0).max(600).optional() }),
      execute: async ({ id, wait_seconds = 0 }) => redact(await taskOutput(id, ctx.threadId, wait_seconds * 1000), await env()),
    }),

    task_stop: tool({
      description: "Stop a background task, and everything it started.",
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => redact(stopTask(id, ctx.threadId), await env()),
    }),
  };
}
