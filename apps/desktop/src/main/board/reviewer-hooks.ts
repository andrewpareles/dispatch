import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Chat, Result, Task } from "../../shared/model";
import { tool, type Tool } from "../agents/bridge";
import type { Files } from "../files";
import type { Swarm } from "./swarm";
import type { Tasks } from "./tasks";

/** A swarm's reviewers: agents that only read, which its manager adds, and what each is told and given each turn. */

/** What a reviewer checks: a sentence that says so at once, "Check that …". */
const INSTRUCTIONS_CHARS = 240;
const Instructions = z
  .string()
  .trim()
  .min(1)
  .max(INSTRUCTIONS_CHARS)
  .refine((text) => /^(check|review) that\b/i.test(text), "Start it with “Check that …”, so it says at once what it checks.");

interface Board {
  tasks: Tasks;
  files: Files;
  swarm: Swarm;
}

/** The manager's: a reviewer for the swarm ("Reviewer N"), its instructions a file of the task's own. */
export function addReviewer(board: Board, at: { chat: Chat; task: Task }): Tool {
  const description =
    "Add a reviewer to your swarm (Reviewer 1, Reviewer 2, …): an agent that only reads which, whenever you and your agents have finished a turn that changed something, reviews all the work (your worktree, your agents' work merged in) against the spec and its instructions, and gives its verdict. Add those the spec's key points need, at the start. Its instructions: one sentence that starts “Check that …”, saying concretely what it checks. What it finds comes back to you as a [review] message. The user sees its chat.";
  return tool({ description, schema: z.object({ instructions: Instructions }), run: async ({ instructions }) => {
    const { id, name } = await board.swarm.addReviewer(at.task.id, { brief: { instructions }, cwd: at.chat.cwd, model: at.chat.model });
    // The window links this call to the reviewer's chat by the ID at its end.
    return `Added the reviewer "${name}": it reviews all the work whenever you and your agents have finished. (Its chat: ${id}.)`;
  } });
}

function finishReview(board: Board, at: { chat: Chat; task: Task }): Tool {
  const description = "Give your verdict on the work you've reviewed: pass if it does what the spec and your instructions ask, though you'd have done it differently; fail only for a real gap you can point to, saying what's wrong, where, and what to do.";
  return tool({ description, schema: z.object({ verdict: z.enum(["pass", "fail"]), summary: z.string().min(1), critique: z.string().default("") }), run: async ({ verdict, summary, critique }) => {
    const result: Result = verdict === "pass" ? { state: "passed", summary } : { state: "failed", summary, detail: critique };
    await board.tasks.record(at.task.id, { id: at.chat.id, result });
    return verdict === "pass" ? "Recorded: it passes." : "Recorded: it fails. Your critique goes to the swarm manager.";
  } });
}

const REVIEWER_PROMPT = `You are a reviewer of a task's swarm in Dispatch: an agent that only reads (you can't change files or run commands; run_tests runs the task's tests). Whenever its swarm manager and agents have finished, you're given the work's changes: review all of it, in the task's worktree, against its spec and your instructions. Pass work that does what they ask, though you'd have done it differently; fail it only for a real gap you can point to. End each review with finish_review (in the MCP server "dispatch"): your verdict is what the manager gets. The user sees this chat and may write to you.`;

/** A reviewer's turn: it only reads; it's told the spec as it is now, then its own instructions (last); its tools, finish_review and run_tests. */
export async function reviewerTurn(board: Board, at: { chat: Chat; task: Task; runTests: Tool }): Promise<{ tools: Record<string, Tool>; instructions: string; readOnly: boolean }> {
  const spec = (await board.files.spec(at.task)).trim();
  const brief = at.chat.brief ? (await readFile(at.chat.brief, "utf8").catch(() => "")).trim() : "";
  const skills = await board.files.skills(at.task.projectId);
  const instructions = [REVIEWER_PROMPT, ...skills, `The task's spec (spec.md, as it is now):\n\n${spec || "(empty)"}`, `Your instructions (${at.chat.title}):\n${brief || "(none: review against the spec)"}`].join("\n\n");
  return { tools: { finish_review: finishReview(board, at), run_tests: at.runTests }, instructions, readOnly: true };
}
