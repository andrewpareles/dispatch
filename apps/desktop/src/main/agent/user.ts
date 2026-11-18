import { z } from "zod";
import { ENV_NAME } from "../envVars";
import { tool, type ToolContext } from "./context";

/** The tool that ends a reply: the chat then shows as waiting on the user until they reply. */
export const WAIT_TOOL = "wait_for_user";

/** Asking the user things: questions to pick answers to, secrets, and saying the chat waits on them. */
export function userTools(ctx: ToolContext) {
  return {
    [WAIT_TOOL]: tool({
      description:
        "Show the user that this chat is waiting on them (the app marks it in its sidebar until they reply), when you can't go on without them: an answer, a review, a decision, or something only they can do. Say what you need in your reply first; calling this ends your reply.",
      inputSchema: z.object({
        awaiting: z.string().describe('What you\'re waiting for, in 4 words or fewer, e.g. "Review the plan"'),
      }),
      execute: async ({ awaiting }) => {
        if (!awaiting.trim() || awaiting.trim().split(/\s+/).length > 4) throw new Error("Say what you're waiting for in 1 to 4 words.");
        ctx.notify(awaiting.trim());
        return { shown: true };
      },
    }),

    todo_write: tool({
      description:
        "Keep a checklist of a task's steps, which the user sees in the chat: use it for work with several steps. Send the whole list each time it changes, each step pending, in_progress (one at a time) or completed; mark a step completed as soon as it's done.",
      inputSchema: z.object({
        todos: z
          .array(
            z.object({
              content: z.string().describe("The step, in the imperative, e.g. \"Add the settings page\""),
              status: z.enum(["pending", "in_progress", "completed"]),
            }),
          )
          .min(1)
          .max(30),
      }),
      execute: async ({ todos }) => ({ done: todos.filter((t) => t.status === "completed").length, of: todos.length }),
    }),

    ask_user: tool({
      description:
        "Ask the user 1 to 4 questions, each with 2 to 4 options to pick from; they can also type an answer of their own. Use it when a choice is theirs to make (an approach, a name, which of several things) and the answer changes what you do. Waits for their answers.",
      inputSchema: z.object({
        questions: z
          .array(
            z.object({
              question: z.string().describe("The whole question, ending with a question mark"),
              header: z.string().max(16).describe('A label of a word or two, e.g. "Auth method"'),
              options: z
                .array(
                  z.object({
                    label: z.string().describe("1 to 5 words"),
                    description: z.string().optional().describe("What choosing it means"),
                  }),
                )
                .min(2)
                .max(4),
              multiSelect: z.boolean().optional().describe("Whether they can pick more than one"),
            }),
          )
          .min(1)
          .max(4),
      }),
      execute: async ({ questions }, { toolCallId }) => {
        if (new Set(questions.map((q) => q.question)).size < questions.length) throw new Error("Each question must be different.");
        const answers = await ctx.ask(toolCallId, { kind: "questions", questions });
        if (!answers || typeof answers !== "object") throw new Error("The user skipped these questions.");
        return { answers };
      },
    }),

    ...(ctx.env &&
      ctx.cwd !== null && {
        request_env_var: tool({
          description:
            "Ask the user for a secret your commands need, like an API key, as an environment variable. They type it into a hidden field: you never see it, and from then on every command you run in this project has it (in later chats too), with its value hidden from the output. Never ask for a secret in the chat instead.",
          inputSchema: z.object({
            name: z.string().regex(ENV_NAME).describe("e.g. STRIPE_SECRET_KEY"),
            reason: z.string().describe("What it's for, in a sentence the user sees"),
            replace: z.boolean().optional().describe("Ask again though it's set, e.g. when the value they gave was wrong"),
          }),
          execute: async ({ name, reason, replace }, { toolCallId }) => {
            const env = ctx.env!;
            if (!replace && (await env.names()).includes(name)) return { name, set: true, note: "It was already set." };
            const answer = await ctx.ask(toolCallId, { kind: "env", name, reason });
            if (!answer || typeof answer !== "object" || !("value" in answer) || typeof answer.value !== "string") {
              throw new Error(`The user didn't give ${name}.`);
            }
            await env.set(name, answer.value);
            return { name, set: true };
          },
        }),
      }),
  };
}
