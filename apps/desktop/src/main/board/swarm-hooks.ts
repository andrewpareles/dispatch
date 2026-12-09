import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Chat, Message, Settings, Task } from "../../shared/model";
import { tool, type Tool } from "../agents/bridge";
import type { ChatHooks, Chats } from "../chats";
import type { Files } from "../files";
import { branchOf } from "../git";
import { ask } from "../live";
import { notify } from "../notify";
import type { Checks } from "./checks";
import type { Prs } from "./prs";
import { addReviewer, reviewerTurn } from "./reviewer-hooks";
import type { Swarm } from "./swarm";
import type { Tasks } from "./tasks";

/** A swarm's tools and instructions: its manager's (its tests, its reviewers, its agents), and its agents'. */

const WAIT_SECONDS = 50;
const MAX_WAIT_SECONDS = 600;
const MS = 1000;

interface Board {
  tasks: Tasks;
  checks: Checks;
  chats: Chats;
  prs: Prs;
  files: Files;
  swarm: Swarm;
}

/** What a chat's agent said last: its report. */
function lastWords(chat: Chat): string {
  const texts = chat.messages.filter((m): m is Extract<Message, { role: "agent" }> => m.role === "agent").flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])));
  return texts.at(-1)?.trim() ?? "(It said nothing.)";
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
    signal.addEventListener("abort", () => resolve(), { once: true });
  });

function askUser(chat: Chat): Tool {
  const Questions = z.object({ questions: z.array(z.object({ question: z.string(), options: z.array(z.string()) })).min(1) });
  const description = "Ask the user questions, each with options to pick from (they can also answer in their own words), and wait for their answers.";
  return tool({ description, schema: Questions, run: async ({ questions }, signal) => {
    notify({ id: chat.id, title: chat.title, what: questions.map((q) => q.question).join(" · ") });
    const answer = await ask({ kind: "questions", id: randomUUID(), chatId: chat.id, questions }, signal);
    return answer.kind === "questions" ? Object.entries(answer.answers).map(([q, a]) => `${q}\n→ ${a}`).join("\n\n") : "The user skipped the questions.";
  } });
}

function runTests(board: Board, at: { task: Task; settings: Settings }): Tool {
  const { settings } = at;
  const description = "Run the task's tests (all, or those named), one after another: how each went, and the end of a failing one's output. The user sees the results.";
  return tool({ description, schema: z.object({ tests: z.array(z.string()).optional() }), run: async ({ tests: names = [] }, signal) => {
    const tests = settings.tests.filter((t) => t.on && (!names.length || names.some((n) => n.toLowerCase() === t.name.toLowerCase())));
    if (!tests.length) return `No such tests. Its tests: ${settings.tests.map((t) => t.name).join(", ") || "none yet."}`;
    const failures = await board.checks.runTests(at.task, { tests, signal });
    const lines = tests.map((t) => `${failures.some((f) => f.name === t.name) ? "✗" : "✓"} ${t.name}`);
    return [lines.join("\n"), ...failures.map((f) => `${f.name}: ${f.summary}\n${f.detail}`)].join("\n\n");
  } });
}

function startAgent(board: Board, at: { chat: Chat; task: Task }): Tool {
  const description =
    "Start an agent of your swarm (Agent 1, Agent 2, …), for a part of the work you can hand off whole. It works in a worktree of its own, on a branch from your last commit: commit what it needs first. It's a chat of its own, which the user sees and can write to; it sees nothing of this chat, so give it all it needs to know. wait_for_agents gives its report and its branch, which you merge into yours (git merge).";
  return tool({ description, schema: z.object({ prompt: z.string().min(1) }), run: async ({ prompt }) => {
    const { id, name, branch } = await board.swarm.add(at.task.id, { source: at.chat.cwd, model: at.chat.model });
    await board.chats.send(id, { role: "user", text: prompt });
    // Said once its worktree's made: one that couldn't be is gone again, and the manager told why.
    await board.swarm.ready(id).catch(async (error: unknown) => {
      await board.swarm.remove(id);
      throw error;
    });
    // The window links this call to the agent's chat by the ID at its end.
    return `Started ${name} in a worktree of its own, on branch ${branch ?? (await branchOf(at.chat.cwd))}. wait_for_agents gives its report once it's done. (Its chat: ${id}.)`;
  } });
}

function waitForAgents(board: Board, at: { chat: Chat; task: Task; reported: Set<string> }): Tool {
  const description = `Wait for your swarm's agents to finish (up to \`seconds\`, ${String(WAIT_SECONDS)} if not given), and get the reports of those that have since you last asked.`;
  return tool({ description, schema: z.object({ seconds: z.number().min(1).max(MAX_WAIT_SECONDS).optional() }), run: async ({ seconds = WAIT_SECONDS }, signal) => {
    const waiting = (await board.tasks.find(at.task.id)).agents.filter((id) => !at.reported.has(id));
    await Promise.race([Promise.all(waiting.map((id) => board.chats.whenIdle(id))), sleep(seconds * MS, signal)]);
    const reports = await Promise.all(
      waiting.map(async (id) => {
        const agent = await board.chats.get(id);
        // Gone, or one the user made and hasn't written to yet: nothing to report.
        if (!agent?.messages.length) return "";
        if (board.chats.isRunning(id)) return `${agent.title}: still working.`;
        at.reported.add(id);
        return `${agent.title} (branch ${await branchOf(agent.cwd)}) reports:\n${lastWords(agent)}`;
      }),
    );
    return reports.filter(Boolean).join("\n\n") || "No agents are working.";
  } });
}

function createPr(board: Board, at: { task: Task; settings: Settings }): Tool {
  const description = "Make the task's pull request, when the user asks for it, or when its reviewers have passed it and the project says to: its tests run first (if any fail, you get them to fix, and call it again), then what's left is committed, its branch pushed, and the pull request made with gh, and merged if the project says so.";
  return tool({ description, schema: z.object({ title: z.string().min(1), body: z.string().min(1) }), run: async (draft, signal) => {
    const tests = at.settings.tests.filter((t) => t.on);
    const failures = await board.checks.runTests(at.task, { tests, signal });
    if (failures.length) return [`Not made: ${failures.length === 1 ? "a test failed" : `${String(failures.length)} tests failed`}. Fix them, then call create_pr again.`, ...failures.map((f) => `${f.name}: ${f.summary}\n${f.detail}`)].join("\n\n");
    return board.prs.open(at.task.id, draft);
  } });
}

function mergePr(board: Board, task: Task): Tool {
  return tool({ description: "Merge the task's pull request, when the user asks you to.", schema: z.object({}), run: () => board.prs.merge(task.id, { asked: true, draft: null }) });
}

async function managerPrompt(board: Board, at: { task: Task; settings: Settings }): Promise<string> {
  const tests = at.settings.tests.filter((t) => t.on);
  const docs = await board.files.docs(at.task.projectId);
  const reviewers = (await Promise.all(at.task.reviewers.map(async (id) => (await board.chats.get(id))?.title))).filter(Boolean);
  const testLines = tests.map((t) => `- ${t.name}: ${t.command}`).join("\n");
  return [
    `You are the swarm manager of a task on a software project's board in Dispatch, working in the task's own git worktree. The task's spec is your first message (it's ${board.files.specPath(at.task)}); what the user writes to you later is added to it, as a follow-up under its "followups:" line, and an edit of the whole spec comes in full.`,
    'Dispatch\'s tools are in the MCP server named "dispatch": ask_user, run_tests, stop_reviews, start_agent, wait_for_agents, add_reviewer, create_pr and merge_pr. Start your swarm\'s agents with start_agent, never your own subagents: each is a chat the user sees, in a worktree and on a branch of its own, so merge an agent\'s branch into yours (git merge) to have its work; the user may start agents of the swarm too. Pull requests are made with create_pr and merged with merge_pr, never with git push or gh yourself.',
    tests.length ? `Its tests, which run_tests runs (the fast ones after each real change, the slow ones before you're done; they all run before its pull request):\n${testLines}` : "It has no tests yet.",
    `Its reviewers${reviewers.length ? ` (${reviewers.join(", ")})` : " (none yet)"} are agents of the swarm too, that only read: whenever you and your agents have finished a turn that changed something, each reviews all the work (your worktree) against the spec and its own instructions, without this chat. Add the reviewers the spec's key points need with add_reviewer, at the start (the project's own are there already). What they find comes as a [review] message: fix it and end your turn. If a finding is wrong, or only the user can settle it, call stop_reviews with why.`,
    "When a choice is the user's to make, ask with ask_user. Be concise.",
    ...docs.skills.map((s) => s.text.trim()),
  ].join("\n\n");
}

const AGENT_PROMPT = `You are an agent of a task's swarm in Dispatch, working for its swarm manager (whose message, if any, is your first) or for the user, who sees this chat and may write to you too. You work in a git worktree of your own, on a branch of your own: commit your changes before you end your turn, as your branch is how your work reaches the task. ask_user (in the MCP server "dispatch") asks the user. When you're done, end with a concise report of what you found or changed: it's what the manager reads.`;

/** Once its swarm's done (its manager and its agents all between turns), its reviewers review all the work. */
async function reviewWhenDone(board: Board, taskId: string): Promise<void> {
  const task = await board.tasks.find(taskId);
  if ([...(task.manager ? [task.manager] : []), ...task.agents].some((id) => board.chats.isRunning(id))) return;
  await board.checks.review(taskId);
}

/** What a swarm's chats get each turn, and what follows its manager's and its agents': its review, once they're all done. */
export function swarmHooks(board: Board): ChatHooks {
  /** The agents of each swarm whose reports its manager has had. */
  const reported = new Map<string, Set<string>>();
  return {
    turn: async (chat) => {
      const task = await board.tasks.find(chat.taskId);
      if (chat.role === "agent") {
        await board.swarm.ready(chat.id);
        return { tools: { ask_user: askUser(chat) }, instructions: [AGENT_PROMPT, ...(await board.files.skills(task.projectId))].join("\n\n"), readOnly: false };
      }
      const settings = await board.tasks.settings(task.projectId);
      if (chat.role === "reviewer") return reviewerTurn(board, { chat, task, runTests: runTests(board, { task, settings }) });
      const seen = reported.get(chat.id) ?? new Set<string>();
      reported.set(chat.id, seen);
      const stopReviews = tool({
        description: "Stop the reviewers from reviewing again after your turns, and hand what they found to the user: when a finding is wrong, or only the user can settle it. Not to be done sooner: fix what you can first.",
        schema: z.object({ reason: z.string().min(1) }),
        run: async ({ reason }) => {
          await board.checks.stopReviews(task.id, reason);
          return "Stopped: the review doesn't run again until the user writes to you.";
        },
      });
      const tools = { ask_user: askUser(chat), run_tests: runTests(board, { task, settings }), stop_reviews: stopReviews, start_agent: startAgent(board, { chat, task }), wait_for_agents: waitForAgents(board, { chat, task, reported: seen }), add_reviewer: addReviewer(board, { chat, task }), create_pr: createPr(board, { task, settings }), merge_pr: mergePr(board, task) };
      return { tools, instructions: await managerPrompt(board, { task, settings }), readOnly: false };
    },
    idle: (chat) => {
      if (chat.role !== "reviewer") reviewWhenDone(board, chat.taskId).catch((error: unknown) => console.error("A review failed.", { error }));
    },
  };
}
