import { z } from "zod";
import { HIGH, LOW, MEDIUM, URGENT, type Ai, type Importance } from "../shared/model";
import type { Agents } from "./agents";
import { parseAs } from "./json";
import { track } from "./live";

/**
 * What the board asks a model, on the default agent, reading only: routing a message, and whether a pull request may
 * merge. (Reviewers are agents of a swarm, with chats of their own.) With no model to ask (none signed in, or tests'
 * mock agent) the app's own rules answer.
 */

export type Route = { kind: "new"; title: string; importance: Importance } | { kind: "update"; taskId: string; text: string };
interface Job {
  kind: Ai["kind"];
  label: string;
  instructions: string;
  prompt: string;
  cwd: string | null;
  taskId: string | null;
}

const TITLE_CHARS = 60;
const SPEC_SHOWN = 200;

/** The last JSON object in a reply that parses as `schema`. */
function lastJson<T>(reply: { text: string | null; schema: z.ZodType<T> }): T | null {
  const text = reply.text ?? "";
  const end = text.lastIndexOf("}");
  for (let start = text.lastIndexOf("{", end); start >= 0; start = text.lastIndexOf("{", start - 1)) {
    const parsed = parseAs(text.slice(start, end + 1), reply.schema);
    if (parsed !== null) return parsed;
  }
  return null;
}

/** A title from a message: its first line, cut at a word, without how much it matters ("…: urgent"). */
export function titleOf(text: string): string {
  const line = (text.trim().split("\n")[0] ?? "").replace(/^[-*#\s]+/, "");
  const cut = line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS).replace(/\s+\S*$/, "")}…` : line;
  const title = cut.replace(/\s*[:,;—-]+\s*(urgent|asap|critical|important|low priority)\s*[.!]*$/i, "").replace(/[.!?]+$/, "");
  return title ? title.charAt(0).toUpperCase() + title.slice(1) : "Untitled task";
}

function importanceOf(text: string): Importance {
  if (/\b(urgent|asap|critical|blocker|outage|security|data loss)\b/i.test(text)) return URGENT;
  if (/\b(important|broken|crash(es)?|bug|regression|fails?)\b/i.test(text)) return HIGH;
  return /\b(someday|nice to have|maybe|low priority)\b/i.test(text) ? LOW : MEDIUM;
}

/** Words as a name is matched: lowercase, letters and digits, spaced. */
const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

const RouteSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new"), title: z.string().min(1), importance: z.union([z.literal(URGENT), z.literal(HIGH), z.literal(MEDIUM), z.literal(LOW)]) }),
  z.object({ kind: z.literal("update"), taskId: z.string(), text: z.string().min(1) }),
]);

export class Helpers {
  constructor(private readonly agents: Agents) {}

  private async ask(job: Job): Promise<string | null> {
    const controller = new AbortController();
    const box = track({ kind: job.kind, label: job.label, chatId: null, taskId: job.taskId }, () => controller.abort());
    try {
      return await this.agents.job({ prompt: job.prompt, instructions: job.instructions, cwd: job.cwd, signal: controller.signal });
    } catch (error) {
      console.error("A helper's job failed.", { label: job.label, error });
      return null;
    } finally {
      box.done();
    }
  }

  async route(text: string, tasks: { id: string; title: string; spec: string }[]): Promise<Route & { byRules: boolean }> {
    const board = tasks.map((t) => `- ${t.id} | ${t.title} | ${t.spec.replace(/\s+/g, " ").slice(0, SPEC_SHOWN)}`).join("\n") || "(empty)";
    const instructions = `You route a message typed into a software project's task board. It's either new work (a new task, its spec the whole message) or more for a task on the board (added to its spec). Never split it.
For a new task: a short imperative title (at most 60 characters), and importance (0 urgent, 1 high, 2 medium, 3 low).
Reply with only JSON: {"kind":"new","title":"…","importance":2} or {"kind":"update","taskId":"…","text":"what to add, in the user's words"}`;
    const reply = await this.ask({ kind: "router", label: titleOf(text), instructions, prompt: `The board:\n${board}\n\nThe message:\n${text}`, cwd: null, taskId: null });
    const answer = lastJson({ text: reply, schema: RouteSchema });
    if (answer && (answer.kind === "new" || tasks.some((t) => t.id === answer.taskId))) return { ...answer, byRules: false };
    // The app's rules: a message naming a task ("For “Dark mode”: …") is more for it; else it's a new task.
    const [, named = "", more = ""] = /^(?:for|re|@)\s*[“"']?([^:“”"']{3,80})[”"']?\s*:\s*([\s\S]+)$/i.exec(text.trim()) ?? [];
    const target = named ? tasks.find((t) => words(t.title).includes(words(named))) : undefined;
    if (target) return { kind: "update", taskId: target.id, text: more.trim(), byRules: true };
    return { kind: "new", title: titleOf(text), importance: importanceOf(text), byRules: true };
  }

  async mayMerge(rules: string, pr: { title: string; body: string; stat: string; taskId: string }): Promise<{ merge: boolean; reason: string }> {
    const instructions = `You decide whether a pull request may merge by itself, under the user's rules. Merge only if the rules clearly allow it; when in doubt, don't.
Reply with only JSON: {"merge":true or false,"reason":"a sentence"}`;
    const reply = await this.ask({ kind: "writer", label: `Merge rules for ${pr.title}`, instructions, prompt: `The rules:\n${rules}\n\nThe pull request: ${pr.title}\n\n${pr.body}\n\nFiles:\n${pr.stat}`, cwd: null, taskId: pr.taskId });
    return lastJson({ text: reply, schema: z.object({ merge: z.boolean(), reason: z.string() }) }) ?? { merge: false, reason: "No model to judge your rules: left for you." };
  }
}
