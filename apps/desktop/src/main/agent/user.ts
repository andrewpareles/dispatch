import { z } from "zod";
import { ENV_NAME } from "../envVars";
import { tool, type ToolContext } from "./context";

/** The tool that ends a reply: the chat then shows as waiting on the user until they reply. */
export const WAIT_TOOL = "wait_for_user";

/** In spec mode, how the agent shows the user something: they don't read its replies' text. */
export const TELL_TOOL = "tell_user";

/** In spec mode: the item of the spec a call is about, which it shows under. */
const itemId = z.number().int().positive().describe("The number of the spec item it's about: it shows under that item");

/** Unless the spec has item `id`, an error saying which it has: what's said about an item shows under it, and nowhere else. */
async function known(ctx: ToolContext, input: object): Promise<void> {
  if (!ctx.spec || !("id" in input) || typeof input.id !== "number") return;
  const ids = await ctx.items();
  if (!ids.includes(input.id)) throw new Error(`There's no item ${input.id}. The spec's items are ${ids.join(", ") || "none yet"}.`);
}

/** Asking the user things: questions to pick answers to, secrets, and saying the chat waits on them. */
export function userTools(ctx: ToolContext) {
  return {
    [WAIT_TOOL]: tool({
      description: ctx.spec
        ? "Show the user that this item waits on them (the app marks the chat in its sidebar until they reply), when you can't go on with it without them: an answer, a review, a decision, or something only they can do. What you need from them goes in message, in full: it's what they see, under the item, as they don't read your replies' text. Not for questions you asked with ask_user: those wait on them already. Go on with the other items."
        : "Show the user that this chat is waiting on them (the app marks it in its sidebar until they reply), when you can't go on without them: an answer, a review, a decision, or something only they can do. Say what you need in your reply first; calling this ends your reply.",
      inputSchema: z.object({
        ...(ctx.spec && {
          id: itemId,
          message: z.string().min(1).describe("What you need from them, in full, as Markdown: what to answer (questions with options to pick are ask_user's), or what to look at or do and where. It shows under the item; nothing else of your reply does"),
        }),
        awaiting: z.string().describe('What you\'re waiting for, in 4 words or fewer, e.g. "Review the plan"'),
      }),
      execute: async (input) => {
        await known(ctx, input);
        const { awaiting } = input;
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
      description: ctx.spec
        ? "Ask the user 1 to 4 questions, each with 2 to 4 options to pick from, under an item of their spec; they can also type an answer of their own. Use it when a choice is theirs to make and the answer changes what you do. It doesn't wait: their answers come as a [response <id>] message, and you go on with other items meanwhile."
        : "Ask the user 1 to 4 questions, each with 2 to 4 options to pick from; they can also type an answer of their own. Use it when a choice is theirs to make (an approach, a name, which of several things) and the answer changes what you do. Waits for their answers.",
      inputSchema: z.object({
        ...(ctx.spec && { id: itemId }),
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
      execute: async (input, { toolCallId }) => {
        await known(ctx, input);
        const { questions } = input;
        if (new Set(questions.map((q) => q.question)).size < questions.length) throw new Error("Each question must be different.");
        // A spec's questions show under their item; the answers are a message of their own.
        if (ctx.spec) {
          ctx.notify(questions.length === 1 ? "Answer a question" : `Answer ${questions.length} questions`);
          return { asked: true, note: "Their answers will come as a [response <id>] message." };
        }
        const answers = await ctx.ask(toolCallId, { kind: "questions", questions });
        if (!answers || typeof answers !== "object") throw new Error("The user skipped these questions.");
        return { answers };
      },
    }),

    ...(ctx.env &&
      ctx.cwd !== null && {
        request_env_var: tool({
          description: ctx.spec
            ? "Ask the user for a secret your commands need for an item of their spec, like an API key, as an environment variable. It shows under the item, where they type it into a hidden field: you never see it, and from then on every command you run in this project has it (in later chats too), with its value hidden from the output. Never ask for a secret any other way."
            : "Ask the user for a secret your commands need, like an API key, as an environment variable. They type it into a hidden field: you never see it, and from then on every command you run in this project has it (in later chats too), with its value hidden from the output. Never ask for a secret in the chat instead.",
          inputSchema: z.object({
            ...(ctx.spec && { id: itemId }),
            name: z.string().regex(ENV_NAME).describe("e.g. STRIPE_SECRET_KEY"),
            reason: z.string().describe("What it's for, in a sentence the user sees"),
            replace: z.boolean().optional().describe("Ask again though it's set, e.g. when the value they gave was wrong"),
          }),
          execute: async (input, { toolCallId }) => {
            await known(ctx, input);
            const { name, reason, replace } = input;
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
    ...(ctx.spec && {
      [TELL_TOOL]: tool({
        description:
          "Raise very important follow-up information about an item, for the user to see: a decision they'd want to know of, a problem you hit, or something only they can do. They work from a spec and don't read your replies' text; this shows under the item, where they reply to it ([response <id>]). Never a question: ask with ask_user, or use wait_for_user when you can't go on without them. Briefly, and never a summary of routine work.",
        inputSchema: z.object({
          id: itemId,
          text: z.string().describe("Markdown, shown to the user under the item"),
        }),
        execute: async (input) => {
          await known(ctx, input);
          return "Shown to the user.";
        },
      }),
      answer_question: tool({
        description:
          'Answer an item of the user\'s spec that\'s a question rather than something to do: how or why something is, or what you\'d suggest. It then shows as a question, with your answer under it, the one place they read it. Their reply about it ([response <id>]) you answer the same way: the new answer takes the old one\'s place. A request put as a question ("can you add X?") is something to do: an item, not this. With no id: a question from before every message was numbered ([question] …), the newest waiting for an answer.',
        inputSchema: z.object({
          id: z.number().int().positive().optional().describe("The item's number; none only for a [question] message from before"),
          answer: z.string().min(1).describe("Your answer, as Markdown"),
        }),
        execute: async ({ id }) => {
          if (id === undefined) return { shown: true, question: await ctx.question() };
          await known(ctx, { id });
          return { shown: true };
        },
      }),
      list_items: tool({
        description:
          'List the items of the user\'s spec as they see them: each one\'s number, its words (with what they added to it), and where it stands: queued (not started, or opened again by their reply or what they added), working (you said you\'re on it), waiting (on them: your questions, or wait_for_user), done or irrelevant (as you said with item_status), or revoked (they dropped it); one you answered as a question is marked so. With states, only those in them, as ["queued", "working"] for what\'s left to do.',
        inputSchema: z.object({
          states: z.array(z.enum(["queued", "working", "waiting", "done", "irrelevant", "revoked"])).optional().describe("Only items in these states; all of them if none"),
        }),
        execute: async ({ states }) => {
          const only = states && new Set<string>(states);
          return (await ctx.specItems()).flatMap((item) => (item.id !== null && (!only || only.has(item.state)) ? [{ id: item.id, state: item.state, ...(item.question && { question: true }), text: item.text }] : []));
        },
      }),
      item_status: tool({
        description:
          "Show the user what you're doing with an item of their spec: working on it when you start on it or go back to it (after [response <id>], say), done as soon as it's finished (each time, not once all are), irrelevant when it no longer needs doing (what came after it replaced or undid it, say) or was never something to do (a question to answer is answer_question's). It shows as done or irrelevant only once you say so, and their reply about it or more for it ([response <id>], [add to <id>]) opens it again.",
        inputSchema: z.object({
          id: z.number().int().positive().describe("The item's number"),
          status: z.enum(["working", "done", "irrelevant"]),
        }),
        execute: async ({ id, status }) => {
          await known(ctx, { id });
          ctx.onItem(id, status);
          return "Shown to the user.";
        },
      }),
    }),
  };
}
